import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  createCliStyler,
  renderBrandBanner,
  renderBrandFooter,
  renderCliStep,
  renderStepHeading,
  SCALE_BRAND,
} from '../../src/cli/CliBrand.js'
import { createCliPromptSession, askCliConfirm } from '../../src/cli/CliUx.js'
import { runInteractiveUninstallFlow } from '../../src/cli/uninstallCommands.js'
import { runInteractiveGlobalInstallFlow } from '../../src/setup/GlobalInstallFlow.js'

function noColorStyler() {
  return createCliStyler(new Writable({ write(_c, _e, cb) { cb() } }))
}

function collectOutput(): { stream: Writable; text: () => string } {
  const chunks: string[] = []
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })
  return { stream, text: () => chunks.join('') }
}

describe('interactive CLI branding (R7)', () => {
  it('banner carries author, author site, project site, version and license in both languages', () => {
    const styler = noColorStyler()
    const zh = renderBrandBanner({ lang: 'zh', styler }).join('\n')
    const en = renderBrandBanner({ lang: 'en', styler }).join('\n')
    for (const text of [zh, en]) {
      expect(text).toContain(SCALE_BRAND.name)
      expect(text).toContain('鸿枫 / hongmaple')
      expect(text).toContain(SCALE_BRAND.authorUrl)
      expect(text).toContain(SCALE_BRAND.siteUrl)
      expect(text).toContain(SCALE_BRAND.mirrorSiteUrl)
      expect(text).toContain('Community License v2.0')
      expect(text).toContain('23+')
    }
    expect(zh).toContain('作者')
    expect(zh).toContain('主站')
    expect(zh).toContain('镜像')
    expect(en).toContain('Author')
    expect(en).toContain('Primary')
    expect(en).toContain('Mirror')
  })

  it('footer exposes changelog, roadmap, and community channels', () => {
    const footer = renderBrandFooter('zh', noColorStyler()).join('\n')
    expect(footer).toContain('#changelog')
    expect(footer).toContain('#roadmap')
    expect(footer).toContain('2496155694@qq.com')
    expect(footer).toContain('mapleCx330')
    expect(footer).toContain('628043364')
    expect(footer).toContain('鸿枫技术栈')
  })

  it('steps are numbered with a total, and status markers do not depend on color', () => {
    const styler = noColorStyler()
    expect(renderStepHeading(2, 4, '选择宿主', styler)).toContain('[2/4]')
    expect(renderCliStep(1, 3, 'ok item', 'done', undefined, styler)).toContain('✓')
    expect(renderCliStep(2, 3, 'warn item', 'warn', undefined, styler)).toContain('!')
    expect(renderCliStep(3, 3, 'skip item', 'skip', undefined, styler)).toContain('-')
    expect(renderCliStep(3, 3, 'fail item', 'fail', undefined, styler)).toContain('x')
  })

  it('NO_COLOR produces no ANSI escape sequences', () => {
    const previous = process.env.NO_COLOR
    process.env.NO_COLOR = '1'
    try {
      const styler = createCliStyler(new Writable({ write(_c, _e, cb) { cb() } }))
      expect(styler.enabled).toBe(false)
      expect(renderBrandBanner({ lang: 'zh', styler }).join('\n')).not.toContain('\x1b[')
    } finally {
      if (previous === undefined) delete process.env.NO_COLOR
      else process.env.NO_COLOR = previous
    }
  })
})

describe('CLI prompt session', () => {
  it('Ctrl+C / closed input is cancellable and distinguishable', async () => {
    const out = collectOutput()
    const session = createCliPromptSession(Readable.from([]), out.stream)
    await expect(askCliConfirm(session, { title: 'Proceed?', defaultValue: false, lang: 'en' }))
      .rejects.toMatchObject({ name: 'CliCancelledError' })
    session.rl.close()
  })

  it('accepts y/n and the default on empty answer', async () => {
    const out = collectOutput()
    const yesSession = createCliPromptSession(Readable.from(['y\n']), out.stream)
    expect(await askCliConfirm(yesSession, { title: 'Proceed?', defaultValue: false, lang: 'en' })).toBe(true)
    yesSession.rl.close()
    const defaultSession = createCliPromptSession(Readable.from(['\n']), out.stream)
    expect(await askCliConfirm(defaultSession, { title: 'Proceed?', defaultValue: true, lang: 'en' })).toBe(true)
    defaultSession.rl.close()
  })
})

describe('website roadmap data source (R6)', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

  it('binds releases.js current version to package.json and keeps both anchors in the nav', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
    const releases = readFileSync(resolve(root, 'docs/releases.js'), 'utf8')
    const current = releases.match(/current:\s*'([^']+)'/)?.[1]
    expect(current).toBe(pkg.version)
    const html = readFileSync(resolve(root, 'docs/index.html'), 'utf8')
    for (const anchor of ['roadmap', 'changelog']) {
      expect(html).toContain(`id="${anchor}"`)
      expect(html).toContain(`href="#${anchor}"`)
    }
  })

  it('keeps ROADMAP.md present and linked from CHANGELOG.md', () => {
    const roadmap = readFileSync(resolve(root, 'ROADMAP.md'), 'utf8')
    expect(roadmap).toContain('Now')
    expect(roadmap).toContain('Next')
    expect(readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8')).toContain('ROADMAP.md')
  })

  it('exposes accessible roadmap status filters wired to the render pass', () => {
    const html = readFileSync(resolve(root, 'docs/index.html'), 'utf8')
    const siteJs = readFileSync(resolve(root, 'docs/site.js'), 'utf8')
    expect(html).toContain('id="roadmapFilters"')
    expect(html).toContain('role="group"')
    expect(html).toContain('id="roadmapFilterStatus"')
    expect(html).toContain('aria-live="polite"')
    for (const filter of ['all', 'active', 'released', 'planned']) {
      expect(html).toContain(`data-rm-filter="${filter}"`)
    }
    expect(siteJs).toContain("roadmapFilter = 'all'")
    expect(siteJs).toContain('bindRoadmapFilter()')
    expect(siteJs).toContain('syncRoadmapFilterControls()')
  })

  it('mirrors GitHub Milestones read-only with accessible loading / empty / failure states', () => {
    const html = readFileSync(resolve(root, 'docs/index.html'), 'utf8')
    const siteJs = readFileSync(resolve(root, 'docs/site.js'), 'utf8')
    expect(html).toContain('id="milestoneSync"')
    expect(html).toContain('id="milestoneStatus"')
    expect(html).toContain('id="milestoneList"')
    expect(html).toContain('id="milestoneRefresh"')
    expect(html).toMatch(/<[a-z][^>]*\bid="milestoneStatus"[^>]*\baria-live="polite"/i)
    expect(html).toContain('https://github.com/hongmaple0820/scale-engine/milestones')
    expect(siteJs).toContain('https://api.github.com/repos/hongmaple0820/scale-engine/milestones?state=all&per_page=100&sort=due_on&direction=asc')
    for (const marker of ['function normalizeMilestone(', 'function renderMilestones(', 'function loadMilestones(', 'function bindMilestones(', 'loadMilestones()', 'renderMilestones()']) {
      expect(siteJs).toContain(marker)
    }
    for (const key of ['milestoneLoading', 'milestoneEmpty', 'milestoneFailed', 'milestoneProgress']) {
      expect(siteJs).toContain(`${key}:`)
    }
    // 只读契约：里程碑代码不得携带写入方法或 token 请求头。
    const milestoneBlock = siteJs.slice(siteJs.indexOf('var MS_GITHUB_API'), siteJs.indexOf('function renderChangelog('))
    expect(milestoneBlock).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i)
    expect(milestoneBlock).not.toMatch(/Authorization/i)
  })
})

describe('interactive uninstall (R7)', () => {
  it('surfaces personal data paths and keeps data when the user declines purge', async () => {
    const out = collectOutput()
    const result = await runInteractiveUninstallFlow({
      lang: 'zh',
      projectDir: process.cwd(),
      input: Readable.from(['n\n']),
      output: out.stream,
    })
    const text = out.text()
    expect(text).toContain('鸿枫 / hongmaple')
    expect(text).toContain('卸载预览')
    expect(result.cancelled).toBe(true)
  })
})

describe('interactive global-first install (R7)', () => {
  it('renders brand card, dual-site links, preview box, and safely cancels without writing', async () => {
    const out = collectOutput()
    const syncedCalls: boolean[] = []
    const result = await runInteractiveGlobalInstallFlow({
      lang: 'zh',
      explicitLang: true,
      agents: ['codex'],
      pluginMode: 'standards-only',
      input: Readable.from(['n\n']),
      output: out.stream,
      syncImpl: (opts) => {
        syncedCalls.push(Boolean(opts?.dryRun))
        return {
          ok: true,
          dryRun: Boolean(opts?.dryRun),
          homeDir: opts?.homeDir ?? '/tmp',
          syncedCount: opts?.dryRun ? 0 : 1,
          totalSelected: 1,
          customRulesCount: 0,
          sharedSkillsDir: '/tmp/.scale/skills',
          targets: [{ id: 'codex', displayName: 'Codex', detected: true, status: 'planned', rulePath: '/tmp/.codex/AGENTS.md', uiPanelMode: 'none', uiOpenHint: '' }],
        }
      },
      ensureDirsImpl: () => {},
    })
    const text = out.text()
    expect(text).toContain('◈ SCALE')
    expect(text).toContain('鸿枫 / hongmaple')
    expect(text).toContain(SCALE_BRAND.siteUrl)
    expect(text).toContain(SCALE_BRAND.mirrorSiteUrl)
    expect(text).toContain('纯全局用户级')
    expect(text).toContain('将执行以下全局变更')
    expect(result.cancelled).toBe(true)
    expect(syncedCalls).toEqual([true])
  })

  it('defaults host plugin installation to SharedKernel (shared) when user accepts defaults', async () => {
    const out = collectOutput()
    const pluginCalls: Array<{ mode?: string; platforms?: string[] }> = []
    const result = await runInteractiveGlobalInstallFlow({
      lang: 'zh',
      explicitLang: true,
      agents: ['codex'],
      input: Readable.from(['\n', '\n']),
      output: out.stream,
      syncImpl: (opts) => ({
        ok: true,
        dryRun: Boolean(opts?.dryRun),
        homeDir: opts?.homeDir ?? '/tmp',
        syncedCount: opts?.dryRun ? 0 : 1,
        totalSelected: 1,
        customRulesCount: 0,
        sharedSkillsDir: '/tmp/.scale/skills',
        targets: [{ id: 'codex', displayName: 'Codex', detected: true, status: 'synced', rulePath: '/tmp/.codex/AGENTS.md', uiPanelMode: 'none', uiOpenHint: '' }],
      }),
      installPluginsImpl: (opts) => {
        pluginCalls.push({ mode: opts?.mode, platforms: opts?.platforms as string[] | undefined })
        return {
          ok: true,
          mode: opts?.mode ?? 'shared',
          targets: (opts?.platforms ?? []) as any,
          results: [{
            ok: true,
            platform: 'codex',
            displayName: 'OpenAI Codex',
            action: 'installed',
            runtimeMode: opts?.mode ?? 'shared',
            installDir: '/tmp/.codex/plugins/scale-engine',
            version: '0.63.0',
            hostConnected: true,
            message: 'installed codex (shared)',
          }],
        }
      },
      ensureDirsImpl: () => {},
    })

    expect(result.ok).toBe(true)
    expect(result.pluginMode).toBe('shared')
    expect(pluginCalls).toHaveLength(1)
    expect(pluginCalls[0]).toEqual({ mode: 'shared', platforms: ['codex'] })
    expect(out.text()).toContain('共享全局内核（省空间推荐）')
  })
})
