import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

type DocsHealthReport = {
  ok: boolean
  failures: Array<{ id: string; file?: string; message: string }>
}

type DocsHealthModule = {
  runDocsHealth: (options: { root: string; checks?: string[] }) => DocsHealthReport
}

let dirs: string[] = []

function write(root: string, relPath: string, content: string) {
  const path = join(root, relPath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-docs-health-'))
  dirs.push(dir)

  for (const file of [
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'docs/README.md',
    'docs/guides/GETTING_STARTED.md',
    'docs/guides/DEVELOPMENT_WORKFLOW.md',
    'docs/workflow/README.md',
    'docs/workflow/GATES_AND_SCORE.md',
  ]) {
    write(dir, file, `# ${file}\n\nMaintained document.\n`)
  }

  write(dir, 'package.json', JSON.stringify({ name: 'demo' }, null, 2))
  write(dir, '.agent/project.json', JSON.stringify({ version: '1.1' }, null, 2))
  write(dir, '.scale/verification.json', JSON.stringify({ version: 1, profiles: { default: {} } }, null, 2))
  write(dir, '.scale/resource-policy.json', JSON.stringify({ version: 1, maxGitFileSizeBytes: 16 }, null, 2))
  write(dir, '.scale/workspace.json', JSON.stringify({ version: 1 }, null, 2))
  return dir
}

async function docsHealth(): Promise<DocsHealthModule> {
  return await import('../../scripts/workflow/docs-health.mjs') as DocsHealthModule
}

afterEach(() => {
  for (const dir of dirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
  dirs = []
})

describe('docs-health gate', () => {
  it('passes a healthy maintained documentation and config surface', async () => {
    const dir = makeProject()
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['source-doc-health', 'config-health', 'markdown-link-health'] })

    expect(report.ok).toBe(true)
    expect(report.failures).toEqual([])
  })

  it('blocks duplicate JSON keys in workflow config', async () => {
    const dir = makeProject()
    write(dir, '.scale/verification.json', '{ "profiles": { "ci": {}, "ci": {} } }\n')
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['config-health'] })

    expect(report.ok).toBe(false)
    expect(report.failures[0].message).toContain('duplicate JSON key: profiles.ci')
  })

  it('blocks maintained docs with merge markers or mojibake signatures', async () => {
    const dir = makeProject()
    write(dir, 'docs/workflow/README.md', '# Broken\n\n<<<<<<< HEAD\ncontent\n=======\n鈥滀贡鐮佲€�\n>>>>>>> branch\n')
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['source-doc-health'] })

    expect(report.ok).toBe(false)
    expect(report.failures.map(failure => failure.message)).toEqual(expect.arrayContaining([
      'merge marker detected',
      'possible mojibake or replacement characters detected',
    ]))
  })

  it('blocks root-level runtime artifacts', async () => {
    const dir = makeProject()
    write(dir, 'debug-screenshot.png', 'not really a png')
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['root-artifact-placement'] })

    expect(report.ok).toBe(false)
    expect(report.failures[0]).toMatchObject({
      id: 'root-artifact-placement',
      file: 'debug-screenshot.png',
    })
  })

  it('blocks broken internal markdown links', async () => {
    const dir = makeProject()
    write(dir, 'docs/workflow/README.md', '# Workflow\n\nSee [missing](missing.md).\n')
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['markdown-link-health'] })

    expect(report.ok).toBe(false)
    expect(report.failures[0].message).toContain('broken internal markdown link: missing.md')
  })
})

function makeSiteProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-site-sync-'))
  dirs.push(dir)
  const files = [
    'package.json',
    'src/api/cli.ts',
    'docs/index.html',
    'docs/site.css',
    'docs/site.js',
    'docs/releases.js',
    'docs/docs-manifest.js',
    'ROADMAP.md',
    'CHANGELOG.md',
    'LICENSE',
    'README.md',
    'README.en.md',
    'docs/guides/GETTING_STARTED.md',
    'docs/guides/LEARNING_PATH.md',
    'assets/brand/scale-engine-icon.svg',
  ]
  for (const file of files) {
    write(dir, file, readFileSync(join(REPO_ROOT, file), 'utf8'))
  }
  const pagesDir = join(REPO_ROOT, 'docs', 'pages')
  for (const entry of readdirSync(pagesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      write(dir, `docs/pages/${entry.name}`, readFileSync(join(pagesDir, entry.name), 'utf8'))
    }
  }
  const startDir = join(REPO_ROOT, 'docs', 'start')
  for (const entry of readdirSync(startDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      write(dir, `docs/start/${entry.name}`, readFileSync(join(startDir, entry.name), 'utf8'))
    }
  }
  for (const asset of ['wxPay.jpg', 'zfb.jpg', 'wechat-public.jpg']) {
    write(dir, `docs/assets/${asset}`, '')
  }
  write(dir, 'docs/assets/scale-engine-icon.svg', readFileSync(join(REPO_ROOT, 'docs/assets/scale-engine-icon.svg'), 'utf8'))
  return dir
}

describe('site release sync and command contract gates', () => {
  const checks = ['site-release-sync', 'cli-command-contract']

  it('官网数据与文档命令一致时通过', async () => {
    const dir = makeSiteProject()
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(true)
    expect(report.failures).toEqual([])
  })

  it('官网版本漂移时阻断发版', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'docs/releases.js')
    const text = readFileSync(path, 'utf8')
    const current = /current: '([^']+)'/.exec(text)?.[1]
    expect(current).toBeTruthy()
    write(dir, 'docs/releases.js', text.replace(`current: '${current}'`, "current: '0.0.1'"))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('does not match package.json version'))).toBe(true)
  })

  it('窄屏媒体查询隐藏主导航时阻断', async () => {
    const dir = makeSiteProject()
    const css = readFileSync(join(dir, 'docs/site.css'), 'utf8')
    write(dir, 'docs/site.css', `${css}\n@media (max-width: 1120px) { .nav-links { display: none; } }\n`)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('hides the primary navigation'))).toBe(true)
  })

  it('窄屏导航缺少横向滚动兜底时阻断', async () => {
    const dir = makeSiteProject()
    const css = readFileSync(join(dir, 'docs/site.css'), 'utf8')
    write(dir, 'docs/site.css', css.replaceAll('overflow-x: auto;', 'overflow-x: visible;'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('horizontal-scroll fallback'))).toBe(true)
  })

  it('官网缺少快速上到顶 / 下到底控件时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replace('id="jumpBottom"', 'id="jumpBottom-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('quick top/bottom jump control'))).toBe(true)
  })

  it('快速跳转缺少减动效或平滑滚动实现时阻断', async () => {
    const dir = makeSiteProject()
    const siteJs = readFileSync(join(dir, 'docs/site.js'), 'utf8')
    write(dir, 'docs/site.js', siteJs.replace('prefers-reduced-motion: reduce', 'prefers-reduced-motion: no-preference'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('quick jump behavior'))).toBe(true)
  })

  it('导航锚点指向不存在的章节时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replace('href="#faq"', 'href="#faq-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('navigation target #faq-missing has no matching id'))).toBe(true)
  })

  it('教程里出现未注册的 CLI 命令时阻断', async () => {
    const dir = makeSiteProject()
    const quickstart = join(dir, 'docs/start/quickstart.md')
    write(dir, 'docs/start/quickstart.md', `${readFileSync(quickstart, 'utf8')}\n\`\`\`bash\nscale not-a-command --json\n\`\`\`\n`)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('scale not-a-command') && failure.message.includes('not registered'))).toBe(true)
  })

  it('文档中的 Node 版本低于 engines.node 时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'docs/guides/LEARNING_PATH.md')
    write(dir, 'docs/guides/LEARNING_PATH.md', readFileSync(path, 'utf8').replace('Node.js 22.12+', 'Node.js 18+'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('below package.json engines.node minimum'))).toBe(true)
  })

  it('留言板章节缺失时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replace('id="guestbook"', 'id="guestbook-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('required section id #guestbook is missing'))).toBe(true)
  })

  it('仓库文档改动后未重新生成站内文档页时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'README.md')
    write(dir, 'README.md', `${readFileSync(path, 'utf8')}\n\nAppended line that was never rendered.\n`)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('docs/docs-manifest.js is stale relative to repo docs'))).toBe(true)
    expect(report.failures.some(failure => failure.message.includes('doc page is stale: docs/pages/readme.js'))).toBe(true)
  })

  it('站内文档深链指向清单外 slug 时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replace('href="#doc/license"', 'href="#doc/not-a-doc"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('in-site doc link #doc/not-a-doc is not in docs/docs-manifest.js'))).toBe(true)
  })

  it('站内文档页清单缺失时阻断', async () => {
    const dir = makeSiteProject()
    rmSync(join(dir, 'docs/docs-manifest.js'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('docs/docs-manifest.js is missing'))).toBe(true)
  })

  it('浏览量计数节点缺失时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replace('id="hud-telemetry-pv"', 'id="hud-telemetry-pv-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('overview social-proof id #hud-telemetry-pv is missing'))).toBe(true)
  })

  it('第一方计数 Worker 端点缺失时阻断', async () => {
    const dir = makeSiteProject()
    const siteJs = readFileSync(join(dir, 'docs/site.js'), 'utf8')
    write(dir, 'docs/site.js', siteJs.replace('https://stats.hongmaple.top', 'https://example.invalid'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes("docs/site.js must include first-party telemetry marker var TELEMETRY_API = 'https://stats.hongmaple.top'"))).toBe(true)
  })

  it('多仓库留言端点缺失时阻断', async () => {
    const dir = makeSiteProject()
    const siteJs = readFileSync(join(dir, 'docs/site.js'), 'utf8')
    write(dir, 'docs/site.js', siteJs.replace(
      'https://gitee.com/api/v5/repos/hongmaple/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc',
      'https://example.invalid/gitee-issues',
    ))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('docs/site.js must query guestbook source https://gitee.com/api/v5/repos/hongmaple/scale-engine/issues'))).toBe(true)
  })

  it('GitHub 留言限流回退端点缺失时阻断', async () => {
    const dir = makeSiteProject()
    const siteJs = readFileSync(join(dir, 'docs/site.js'), 'utf8')
    write(dir, 'docs/site.js', siteJs.replace(
      'https://api.github.com/search/issues?q=repo%3Ahongmaple0820%2Fscale-engine+is%3Aissue+in%3Atitle+%22%5BGuestbook%5D%22&per_page=100&sort=created&order=desc',
      'https://example.invalid/github-search',
    ))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('docs/site.js must query guestbook source https://api.github.com/search/issues'))).toBe(true)
  })

  it('留言板仓库选择器缺失时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replaceAll('name="gbTarget"', 'name="gbTarget-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('must offer a guestbook repository selector'))).toBe(true)
  })

  it('官网仍用占位 logo 或未引用官方品牌图标时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replaceAll('./assets/scale-engine-icon.svg', './assets/placeholder-mark.svg'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('must use the official brand icon'))).toBe(true)
  })

  it('官网品牌图标与 assets/brand 源文件不一致时阻断', async () => {
    const dir = makeSiteProject()
    write(dir, 'docs/assets/scale-engine-icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"></svg>\n')
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('website brand icon is stale relative to assets/brand/scale-engine-icon.svg'))).toBe(true)
  })

  it('README 顶部缺少项目官网标注时阻断', async () => {
    const dir = makeSiteProject()
    const readme = readFileSync(join(dir, 'README.md'), 'utf8')
    write(dir, 'README.md', readme.replace('**项目官网：**', '**官网：**'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('README.md header must label 项目官网 with https://hongmaple0820.github.io/scale-engine/'))).toBe(true)
  })

  it('README 顶部作者官网地址写错时阻断', async () => {
    const dir = makeSiteProject()
    const readme = readFileSync(join(dir, 'README.en.md'), 'utf8')
    write(dir, 'README.en.md', readme.replaceAll('https://scale-os.hongmaple.top/', 'https://wrong.example/'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('README.en.md header must label Author Website with https://scale-os.hongmaple.top/'))).toBe(true)
  })

  it('CHANGELOG.md 缺少当前版本段时阻断版本三方一致', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'CHANGELOG.md')
    const text = readFileSync(path, 'utf8')
    const current = /current: '([^']+)'/.exec(readFileSync(join(dir, 'docs/releases.js'), 'utf8'))?.[1]
    expect(current).toBeTruthy()
    const escapedCurrent = current!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const currentDate = new RegExp(`^## ${escapedCurrent} - (\\d{4}-\\d{2}-\\d{2})`, 'm').exec(text)?.[1]
    expect(currentDate).toBeTruthy()
    write(dir, 'CHANGELOG.md', text.replaceAll(`## ${current} - ${currentDate}`, `## 0.0.1 - ${currentDate}`))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes(`CHANGELOG.md has no version section for package.json version ${current}`))).toBe(true)
    expect(report.failures.some(failure => failure.message.includes('CHANGELOG.md latest version section is 0.0.1'))).toBe(true)
  })

  it('CHANGELOG.md 当前版本日期与官网数据不一致时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'CHANGELOG.md')
    const text = readFileSync(path, 'utf8')
    const current = /current: '([^']+)'/.exec(readFileSync(join(dir, 'docs/releases.js'), 'utf8'))?.[1]
    expect(current).toBeTruthy()
    const escapedCurrent = current!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const currentDate = new RegExp(`^## ${escapedCurrent} - (\\d{4}-\\d{2}-\\d{2})`, 'm').exec(text)?.[1]
    expect(currentDate).toBeTruthy()
    write(dir, 'CHANGELOG.md', text.replaceAll(`## ${current} - ${currentDate}`, `## ${current} - 2000-01-01`))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes(`CHANGELOG.md date for ${current} (2000-01-01) does not match docs/releases.js (${currentDate})`))).toBe(true)
  })

  it('路线图条目 zh/en 键不一致时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'docs/releases.js')
    const text = readFileSync(path, 'utf8')
    const mutated = text.replace(/(en:\s*\{\s*)title:( 'Interactive install)/, '$1headline:$2')
    expect(mutated).not.toBe(text)
    write(dir, 'docs/releases.js', mutated)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('roadmap item install-first-mile has mismatched zh/en keys'))).toBe(true)
  })

  it('路线图标题未同步到 ROADMAP.md 时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'ROADMAP.md')
    const text = readFileSync(path, 'utf8')
    expect(text).toContain('官网路线图与更新日志')
    write(dir, 'ROADMAP.md', text.replaceAll('官网路线图与更新日志', '旧版路线图标题'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('ROADMAP.md is missing the zh title for roadmap item site-roadmap'))).toBe(true)
  })

  it('路线图状态枚举非法时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'docs/releases.js')
    const text = readFileSync(path, 'utf8')
    write(dir, 'docs/releases.js', text.replace("status: 'active'", "status: 'doing'"))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('has invalid status "doing"'))).toBe(true)
  })

  it('路线图筛选控件缺失时阻断', async () => {
    const dir = makeSiteProject()
    const path = join(dir, 'docs/index.html')
    const html = readFileSync(path, 'utf8')
    write(dir, 'docs/index.html', html.replace('data-rm-filter="planned"', 'data-rm-filter="planned-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('must provide a roadmap filter control for "planned"'))).toBe(true)
  })

  it('GitHub Milestones 只读镜像区块缺失时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/index.html', html.replace('id="milestoneSync"', 'id="milestoneSync-missing"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('must include the GitHub Milestones read-only mirror (#milestoneSync)'))).toBe(true)
  })

  it('GitHub Milestones 只读同步端点被删时阻断', async () => {
    const dir = makeSiteProject()
    const siteJs = readFileSync(join(dir, 'docs/site.js'), 'utf8')
    const endpoint = 'https://api.github.com/repos/hongmaple0820/scale-engine/milestones?state=all&per_page=100&sort=due_on&direction=asc'
    expect(siteJs).toContain(endpoint)
    write(dir, 'docs/site.js', siteJs.replace(endpoint, 'https://example.invalid/milestones'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes(`docs/site.js must sync GitHub Milestones read-only from ${endpoint}`))).toBe(true)
  })

  it('里程碑同步状态区缺少 aria-live 时阻断', async () => {
    const dir = makeSiteProject()
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    const mutated = html.replace('id="milestoneStatus" class="milestone-status mono" aria-live="polite"', 'id="milestoneStatus" class="milestone-status mono"')
    expect(mutated).not.toBe(html)
    write(dir, 'docs/index.html', mutated)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('milestone sync status #milestoneStatus must announce updates via aria-live="polite"'))).toBe(true)
  })

  it('里程碑 i18n 键单侧缺失时阻断', async () => {
    const dir = makeSiteProject()
    const siteJs = readFileSync(join(dir, 'docs/site.js'), 'utf8')
    const mutated = siteJs.replace("milestoneEmpty: 'No public milestones", "milestoneEmptyMissing: 'No public milestones")
    expect(mutated).not.toBe(siteJs)
    write(dir, 'docs/site.js', mutated)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks })

    expect(report.ok).toBe(false)
    expect(report.failures.some(failure => failure.message.includes('docs/site.js I18N.en is missing milestone mirror key: milestoneEmpty'))).toBe(true)
  })
})

describe('companion-plugin-hygiene gate', () => {
  it('blocks stale companion README, missing offline runtime, and leaked local paths', async () => {
    const dir = makeProject()
    write(dir, 'LICENSE', 'SCALE Engine Community License v2.0\n')
    write(dir, 'docs/assets/wechat-public.jpg', 'qr')
    write(dir, 'packages/magpie-scale/package.json', JSON.stringify({ name: '@hongmaple0820/magpie-scale', version: '0.1.1' }))
    write(dir, 'packages/dsh-scale/package.json', JSON.stringify({ name: '@hongmaple0820/dsh-scale', version: '0.1.4' }))
    write(dir, 'packages/opencode-scale/package.json', JSON.stringify({ name: '@hongmaple0820/opencode-scale', version: '0.1.1' }))
    // Deliberately leak a local machine path and omit offline/scale-mcp.mjs
    const leaked = 'const fallback = "E:' + '/project/scale-engine/dist/api/mcpStdio.js"\n'
    write(dir, 'packages/magpie-scale/dist/bin/scale-mcp.mjs', leaked)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['companion-plugin-hygiene'] })

    expect(report.ok).toBe(false)
    expect(report.failures.some(f => f.message.includes('missing generated companion doc/asset'))).toBe(true)
    expect(report.failures.some(f => f.message.includes('missing standalone offline runtime'))).toBe(true)
    expect(report.failures.some(f => f.message.includes('hardcoded local machine path leaked'))).toBe(true)
  })

  it('passes once companion docs and portable offline runtime are present and clean', async () => {
    const dir = makeProject()
    write(dir, 'LICENSE', 'SCALE Engine Community License v2.0\n')
    write(dir, 'docs/assets/wechat-public.jpg', 'qr')
    write(dir, 'packages/magpie-scale/package.json', JSON.stringify({ name: '@hongmaple0820/magpie-scale', version: '0.1.1' }))
    write(dir, 'packages/dsh-scale/package.json', JSON.stringify({ name: '@hongmaple0820/dsh-scale', version: '0.1.4' }))
    write(dir, 'packages/opencode-scale/package.json', JSON.stringify({ name: '@hongmaple0820/opencode-scale', version: '0.1.1' }))
    const { buildOrCheckCompanionDocs } = await import('../../scripts/release/build-companion-docs.mjs')
    buildOrCheckCompanionDocs(dir, { check: false })
    write(dir, 'packages/magpie-scale/dist/bin/offline/scale-mcp.mjs', '// portable bundle\n'.padEnd(5000, 'x'))
    write(dir, 'packages/opencode-scale/dist/scale-shield.mjs', 'export const ok = true\n')
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['companion-plugin-hygiene'] })

    expect(report.ok).toBe(true)
    expect(report.failures).toEqual([])
  })
})

function makeReleaseDeploymentProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-release-deploy-'))
  dirs.push(dir)
  for (const relPath of [
    'docs/guides/RELEASE_DEPLOYMENT.md',
    'scripts/setup-secrets.mjs',
    'scripts/deploy-site.mjs',
    'scripts/deploy-site.ps1',
    'scripts/deploy-site.sh',
    '.github/workflows/deploy-cloudflare-pages.yml',
    'docs/site-links.js',
    'docs/index.html',
    'docs/site.js',
    'README.md',
    'README.en.md',
    'package.json',
  ]) {
    write(dir, relPath, readFileSync(join(REPO_ROOT, relPath), 'utf8'))
  }
  return dir
}

describe('release-deployment-coupling gate', () => {
  it('RELEASE_DEPLOYMENT.md 与双部署脚本、工作流一致时通过', async () => {
    const dir = makeReleaseDeploymentProject()
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['release-deployment-coupling'] })

    expect(report.ok).toBe(true)
    expect(report.failures).toEqual([])
  })

  it('RELEASE_DEPLOYMENT.md 缺失 --prompt 或 wrangler 版本漂移时阻断', async () => {
    const dir = makeReleaseDeploymentProject()
    const docPath = join(dir, 'docs/guides/RELEASE_DEPLOYMENT.md')
    const raw = readFileSync(docPath, 'utf8')
    write(dir, 'docs/guides/RELEASE_DEPLOYMENT.md', raw.replaceAll('--prompt', '--interactive').replaceAll('wrangler@4.160.0', 'wrangler@3.0.0'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['release-deployment-coupling'] })

    expect(report.ok).toBe(false)
    expect(report.failures.some(f => f.message.includes('--prompt'))).toBe(true)
    expect(report.failures.some(f => f.message.includes('wrangler@4.160.0'))).toBe(true)
  })

  it('Cloudflare 工作流误用不存在的 pages domain add 或版本与 deploy-site.mjs 不一致时阻断', async () => {
    const dir = makeReleaseDeploymentProject()
    const wfPath = join(dir, '.github/workflows/deploy-cloudflare-pages.yml')
    const raw = readFileSync(wfPath, 'utf8')
    write(
      dir,
      '.github/workflows/deploy-cloudflare-pages.yml',
      raw.replace("wranglerVersion: '4.160.0'", "wranglerVersion: '4.176.0'") + '\n# wrangler pages domain add demo\n',
    )
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['release-deployment-coupling'] })

    expect(report.ok).toBe(false)
    expect(report.failures.some(f => f.message.includes('pages domain add'))).toBe(true)
    expect(report.failures.some(f => f.message.includes('wranglerVersion must match deploy-site.mjs'))).toBe(true)
  })

  it('双入口数据源丢主站域名或页脚丢镜像入口时阻断', async () => {
    const dir = makeReleaseDeploymentProject()
    const links = readFileSync(join(dir, 'docs/site-links.js'), 'utf8')
    const html = readFileSync(join(dir, 'docs/index.html'), 'utf8')
    write(dir, 'docs/site-links.js', links.replaceAll('https://scale-engine.hongmaple.top/', 'https://wrong.example.com/'))
    write(dir, 'docs/index.html', html.replace('data-site-link="mirror"', 'data-site-link="removed"'))
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['release-deployment-coupling'] })

    expect(report.ok).toBe(false)
    expect(report.failures.some(f => f.message.includes('dual-host entry source of truth'))).toBe(true)
    expect(report.failures.some(f => f.message.includes('data-site-link="mirror"'))).toBe(true)
  })

  it('README 少一个官网入口或 package.json 少一键部署脚本时阻断', async () => {
    const dir = makeReleaseDeploymentProject()
    const readme = readFileSync(join(dir, 'README.md'), 'utf8').replaceAll('https://scale-engine.hongmaple.top/', 'https://removed.example.com/')
    const pkg = readFileSync(join(dir, 'package.json'), 'utf8').replace('"deploy:both"', '"deploy:disabled"')
    write(dir, 'README.md', readme)
    write(dir, 'package.json', pkg)
    const { runDocsHealth } = await docsHealth()

    const report = runDocsHealth({ root: dir, checks: ['release-deployment-coupling'] })

    expect(report.ok).toBe(false)
    expect(report.failures.some(f => f.message.includes('avoid losing contact'))).toBe(true)
    expect(report.failures.some(f => f.message.includes('deploy:both'))).toBe(true)
  })
})
