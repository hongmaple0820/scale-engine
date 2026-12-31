// scale uninstall — manifest-driven removal of SCALE's footprint in a project
// (plan 2026-10-24 §2.4).
//
// Dry-run by default in non-interactive mode. Interactive TTY flow previews the
// removal list first, keeps personal memory data (`.scale/memory`, memory DBs)
// by default, and requires a second confirmation (typing DELETE) before purging.
// --exec performs:
//   - AGENTS.md / CLAUDE.md: strip the SCALE:BEGIN/END section only (the file
//     itself belongs to the project and may host other content)
//   - regenerable generated docs (manifest kind=external & regenerable, e.g.
//     workflow templates): deleted
//   - platform configs (.claude/settings.json …): NOT deleted wholesale —
//     they may contain the user's own settings. Listed for manual review.
//   - .scale/: removed, except personal memory data preserved by default
//   - registered-but-manifest-missing entries are reported, not acted on

import { defineCommand } from 'citty'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadManifest, KNOWLEDGE_DOCS, PLATFORM_SURFACE } from '../surface/ScaleSurface.js'
import { removeLocalGitExclude } from '../setup/GitGuardian.js'
import { getQuarantineRoot } from '../security/QuarantineManager.js'
import {
  executeGlobalAgentUninstall,
  planGlobalAgentUninstall,
  type GlobalUninstallPlan,
} from '../standards/GlobalLifecycleManager.js'
import {
  askCliConfirm,
  askCliSelect,
  askCliText,
  createCliPromptSession,
  isCliCancelledError,
  type CliPromptSession,
} from './CliUx.js'
import {
  cancellationMessage,
  createCliStyler,
  isInteractiveTty,
  renderBrandBanner,
  renderBrandFooter,
  renderCliStep,
  renderStepHeading,
} from './CliBrand.js'

const SECTION_BEGIN = '<!-- SCALE:BEGIN -->'
const SECTION_END = '<!-- SCALE:END -->'

/** 个人记忆与安全审计数据相对项目目录的候选路径；卸载默认保留，清除需二次确认。 */
const PROJECT_PERSONAL_DATA_CANDIDATES = [
  '.scale/memory',
  '.scale/security',
  '.scale/knowledge.db',
  '.scale/scale.db',
] as const

/** Strip the SCALE:BEGIN/END section from a knowledge doc (exported for tests). */
export function stripScaleSection(text: string): { text: string; removed: boolean } {
  const begin = text.indexOf(SECTION_BEGIN)
  if (begin === -1) return { text, removed: false }
  const end = text.indexOf(SECTION_END, begin)
  const stop = end === -1 ? text.length : end + SECTION_END.length
  const before = text.slice(0, begin)
  const after = text.slice(stop)
  // swallow the blank lines the section leaves behind
  return { text: before.replace(/\r?\n\s*$/, '\n\n') + after.replace(/^\r?\n+/, ''), removed: true }
}

function dirSize(dir: string): number {
  let total = 0
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      total += entry.isDirectory() ? dirSize(full) : statSync(full).size
    }
  } catch { /* unreadable */ }
  return total
}

function tarArchive(sourceDir: string, outFile: string): boolean {
  // Windows 10+/macOS/linux all ship a bsdtar-compatible tar
  const result = spawnSync('tar', ['-czf', outFile, '-C', sourceDir, '.'], { encoding: 'utf-8' })
  return result.status === 0
}

export interface ProjectUninstallPlan {
  dryRun: boolean
  projectDir: string
  scaleDir: string
  docStrips: string[]
  deletions: string[]
  manual: string[]
  unregistered: string[]
  scaleExists: boolean
  scaleBytes: number
  keepEvidence: boolean
  /** 默认保留的个人记忆数据路径（相对项目目录，仅列出实际存在的）。 */
  preservedDataPaths: string[]
}

export interface ProjectUninstallResult extends ProjectUninstallPlan {
  ok: boolean
  executed: boolean
  purgedData: boolean
  archivePath?: string
  removed: string[]
  remainingDataPaths: string[]
  warnings: string[]
}

function collectProjectPersonalData(projectDir: string): string[] {
  return PROJECT_PERSONAL_DATA_CANDIDATES.filter(rel => existsSync(join(projectDir, rel)))
}

export function buildProjectUninstallPlan(projectDir: string, options: { keepEvidence?: boolean } = {}): ProjectUninstallPlan {
  const resolvedDir = resolve(projectDir)
  const scaleDir = join(resolvedDir, '.scale')
  const manifest = loadManifest(scaleDir)
  const docStrips: string[] = []
  const deletions: string[] = []
  const manual: string[] = []
  const unregistered: string[] = []

  for (const doc of KNOWLEDGE_DOCS) {
    const file = join(resolvedDir, doc)
    if (existsSync(file) && readFileSync(file, 'utf-8').includes(SECTION_BEGIN)) docStrips.push(doc)
  }
  for (const w of manifest.writings) {
    if (w.kind !== 'external') continue
    const file = join(resolvedDir, w.path)
    if (!existsSync(file)) continue
    if (w.regenerable) deletions.push(w.path)
    else if (w.path === 'AGENTS.md' || w.path === 'CLAUDE.md') continue
    else manual.push(w.path)
  }
  for (const paths of Object.values(PLATFORM_SURFACE)) {
    for (const rel of paths) {
      if (rel === 'AGENTS.md') continue
      if (existsSync(join(resolvedDir, rel)) && !manual.includes(rel)
        && !manifest.writings.some(w => w.path === rel)) unregistered.push(rel)
    }
  }
  const scaleExists = existsSync(scaleDir)
  return {
    dryRun: true,
    projectDir: resolvedDir,
    scaleDir,
    docStrips,
    deletions,
    manual,
    unregistered,
    scaleExists,
    scaleBytes: scaleExists ? dirSize(scaleDir) : 0,
    keepEvidence: options.keepEvidence !== false,
    preservedDataPaths: collectProjectPersonalData(resolvedDir),
  }
}

function archiveEvidence(projectDir: string, scaleDir: string): { archivePath?: string; error?: string } {
  const keep = ['evidence', 'specs', 'config', 'config.yaml', 'policy.yaml', 'thresholds.json', 'skills.json', 'tools.json', 'output-policy.json', 'memory-providers.json', 'manifest.json', 'layout.json']
    .filter(name => existsSync(join(scaleDir, name)))
  if (keep.length === 0) return {}
  const staging = join(projectDir, '.scale-archive-staging')
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  for (const name of keep) {
    try {
      spawnSync(process.platform === 'win32' ? 'cmd' : 'cp', process.platform === 'win32'
        ? ['/d', 'c', 'xcopy', join(scaleDir, name), join(staging, name), '/e', '/i', '/q', '/y']
        : ['-r', join(scaleDir, name), staging], { encoding: 'utf-8' })
    } catch { /* best-effort per entry */ }
  }
  const archive = join(projectDir, `scale-archive-${new Date().toISOString().slice(0, 10)}.tar.gz`)
  const ok = tarArchive(staging, archive)
  rmSync(staging, { recursive: true, force: true })
  if (!ok) return { error: '归档失败（tar 不可用）——.scale/ 未删除以保护证据。手动归档后重试。' }
  return { archivePath: archive }
}

export function executeProjectUninstall(plan: ProjectUninstallPlan, options: { purgeData?: boolean } = {}): ProjectUninstallResult {
  const result: ProjectUninstallResult = {
    ...plan,
    ok: true,
    dryRun: false,
    executed: true,
    purgedData: Boolean(options.purgeData),
    removed: [],
    remainingDataPaths: [],
    warnings: [],
  }
  for (const doc of plan.docStrips) {
    try {
      const file = join(plan.projectDir, doc)
      const stripped = stripScaleSection(readFileSync(file, 'utf-8'))
      writeFileSync(file, stripped.text, 'utf-8')
      result.removed.push(`${doc}（摘除 SCALE 段落）`)
    } catch { /* best-effort */ }
  }
  for (const rel of plan.deletions) {
    try {
      rmSync(join(plan.projectDir, rel), { recursive: true, force: true })
      result.removed.push(rel)
    } catch { /* best-effort */ }
  }
  try {
    const excludeCleanup = removeLocalGitExclude(plan.projectDir)
    if (excludeCleanup.removed) {
      result.removed.push('.git/info/exclude（移除 SCALE 托管忽略段）')
    }
  } catch (error) {
    result.warnings.push(`清理 .git/info/exclude 托管段失败: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!plan.scaleExists) {
    result.ok = true
    return result
  }

  if (plan.keepEvidence && !result.purgedData) {
    const archived = archiveEvidence(plan.projectDir, plan.scaleDir)
    if (archived.error) {
      result.warnings.push(archived.error)
      result.ok = false
      result.remainingDataPaths = plan.preservedDataPaths
      return result
    }
    if (archived.archivePath) result.archivePath = archived.archivePath
  }

  if (result.purgedData) {
    rmSync(plan.scaleDir, { recursive: true, force: true })
    result.removed.push('.scale/（含个人记忆数据）')
    result.remainingDataPaths = []
    result.ok = true
    return result
  }

  // 默认保留个人记忆数据：只移除 .scale 下非保留项，避免误删用户长期记忆。
  const preservedTopLevel = new Set(plan.preservedDataPaths.map(rel => rel.replace(/^\.scale\//, '').split(/[\\/]/)[0]))
  try {
    for (const entry of readdirSync(plan.scaleDir, { withFileTypes: true })) {
      if (preservedTopLevel.has(entry.name)) continue
      rmSync(join(plan.scaleDir, entry.name), { recursive: true, force: true })
      result.removed.push(`.scale/${entry.name}`)
    }
  } catch (error) {
    result.warnings.push(`清理 .scale 失败: ${error instanceof Error ? error.message : String(error)}`)
  }
  result.remainingDataPaths = plan.preservedDataPaths.filter(rel => existsSync(join(plan.projectDir, rel)))
  result.ok = true
  return result
}

function renderProjectPlan(plan: ProjectUninstallPlan, lang: 'zh' | 'en', write: (line?: string) => void): void {
  const zh = lang === 'zh'
  write(zh ? '\nSCALE 卸载计划（--dry-run 仅预览，交互模式会先确认）:' : '\nSCALE uninstall plan (--dry-run previews only; interactive mode confirms first):')
  if (plan.docStrips.length) {
    write(zh ? '\n  摘除 SCALE 段落（保留文件本身）:' : '\n  Strip SCALE section (keep the file itself):')
    for (const d of plan.docStrips) write(`    - ${d}`)
  }
  if (plan.deletions.length) {
    write(zh ? '\n  删除生成文档:' : '\n  Remove generated docs:')
    for (const d of plan.deletions) write(`    - ${d}`)
  }
  if (plan.manual.length || plan.unregistered.length) {
    write(zh ? '\n  ⚠️  需人工确认的平台配置（含用户自身设置，不自动删）:' : '\n  ! Platform configs needing manual review (may contain your own settings, not deleted automatically):')
    for (const m of plan.manual) write(`    - ${m}`)
    for (const u of plan.unregistered) write(`    - ${u}${zh ? '（未登记）' : ' (unregistered)'}`)
  }
  if (plan.scaleExists) {
    write(zh
      ? `\n  清理 .scale/（${(plan.scaleBytes / 1024).toFixed(1)} KB）${plan.keepEvidence ? ' —— evidence/specs/config 先归档' : ' —— 不归档（--no-keep-evidence）'}`
      : `\n  Clean .scale/ (${(plan.scaleBytes / 1024).toFixed(1)} KB)${plan.keepEvidence ? ' — evidence/specs/config archived first' : ' — no archive (--no-keep-evidence)'}`)
  }
  if (plan.preservedDataPaths.length) {
    write(zh ? '\n  默认保留的个人记忆数据（清除需二次确认）:' : '\n  Personal memory data kept by default (purging requires double confirmation):')
    for (const p of plan.preservedDataPaths) write(`    - ${p}`)
  }
  if (!plan.docStrips.length && !plan.deletions.length && !plan.scaleExists) {
    write(zh ? '\n  未发现 SCALE 产出。' : '\n  No SCALE footprint found.')
  }
}

export interface InteractiveUninstallOptions {
  lang?: 'zh' | 'en'
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  projectDir?: string
  keepEvidence?: boolean
  /** 复用外层交互中心创建的会话（例如无参数 hub）。 */
  session?: CliPromptSession
}

export interface InteractiveUninstallResult {
  uninstalled: boolean
  purged: boolean
  cancelled?: boolean
  interrupted?: boolean
  result?: ProjectUninstallResult
}

/** 交互式卸载：预览清单 → 确认 → 询问是否清除记忆数据（二次确认）→ 执行 → 总结。 */
export async function runInteractiveUninstallFlow(options: InteractiveUninstallOptions = {}): Promise<InteractiveUninstallResult> {
  const output = options.output ?? process.stdout
  const input = options.input ?? process.stdin
  const lang = options.lang ?? 'zh'
  const zh = lang === 'zh'
  const styler = createCliStyler(output)
  const write = (line = '') => output.write(`${line}\n`)
  const ownsSession = !options.session
  const session = options.session ?? createCliPromptSession(input, output)
  const projectDir = resolve(options.projectDir ?? '.')

  try {
    for (const line of renderBrandBanner({
      lang,
      styler,
      subtitle: zh ? '安全卸载向导（默认保留个人记忆数据）' : 'Safe uninstall (keeps personal memory data by default)',
    })) write(line)

    const plan = buildProjectUninstallPlan(projectDir, { keepEvidence: options.keepEvidence })
    write(renderStepHeading(1, 3, zh ? '卸载预览' : 'Uninstall preview', styler))
    renderProjectPlan(plan, lang, write)
    if (!plan.docStrips.length && !plan.deletions.length && !plan.scaleExists) {
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { uninstalled: false, purged: false, result: { ...plan, ok: true, executed: false, purgedData: false, removed: [], remainingDataPaths: plan.preservedDataPaths, warnings: [] } }
    }
    write('')
    write(styler.dim(zh
      ? '  说明：卸载只会摘除 SCALE 段落、清理生成的配置与 .scale 运行数据；个人记忆数据默认保留。'
      : '  Uninstall only strips SCALE sections and removes generated configs and .scale runtime data. Personal memory data is kept by default.'))
    write('')

    const confirmed = await askCliConfirm(session, {
      title: zh ? '确认执行卸载？' : 'Proceed with uninstall?',
      defaultValue: false,
      lang,
    })
    if (!confirmed) {
      write(styler.yellow(zh ? '  已取消卸载，未做任何改动。' : '  Uninstall cancelled; nothing changed.'))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { uninstalled: false, purged: false, cancelled: true }
    }

    write('')
    write(renderStepHeading(2, 3, zh ? '是否同时清除个人记忆数据' : 'Also delete personal memory data', styler))
    let purgeData = false
    if (plan.preservedDataPaths.length > 0) {
      for (const p of plan.preservedDataPaths) write(`    - ${p}`)
      const purgeAns = await askCliConfirm(session, {
        title: zh ? '删除以上数据且不可恢复？' : 'Delete the data above permanently?',
        message: zh ? '默认保留（N）；选择删除后还需输入 DELETE 二次确认。' : 'Kept by default (N); choosing delete requires typing DELETE to confirm.',
        defaultValue: false,
        lang,
      })
      if (purgeAns) {
        const typed = await askCliText(session, {
          title: zh ? '请输入 DELETE 以确认永久删除个人记忆数据' : 'Type DELETE to confirm permanent deletion of personal memory data',
          lang,
        })
        if (typed.trim().toUpperCase() === 'DELETE') {
          purgeData = true
        } else {
          write(styler.yellow(zh ? '  确认文本不匹配，已改为保留个人记忆数据。' : '  Confirmation did not match; personal memory data will be kept.'))
        }
      }
    } else {
      write(zh ? '  未发现个人记忆数据。' : '  No personal memory data found.')
    }

    write('')
    write(renderStepHeading(3, 3, zh ? '执行卸载' : 'Running uninstall', styler))
    const result = executeProjectUninstall(plan, { purgeData })
    write(renderCliStep(1, 3, zh ? '摘除 SCALE 段落与生成文档' : 'Strip sections and remove generated docs', plan.docStrips.length + plan.deletions.length > 0 ? 'done' : 'skip', `${plan.docStrips.length + plan.deletions.length}`, styler))
    write(renderCliStep(2, 3, zh ? '清理 .scale 运行数据' : 'Clean .scale runtime data', result.removed.length > 0 ? 'done' : 'skip', result.archivePath ? (zh ? `归档 ${result.archivePath}` : `archived ${result.archivePath}`) : undefined, styler))
    write(renderCliStep(3, 3, zh ? '处理个人记忆数据' : 'Handle personal memory data', purgeData ? 'warn' : (result.remainingDataPaths.length > 0 ? 'done' : 'skip'), purgeData ? (zh ? '已清除' : 'purged') : (result.remainingDataPaths.length > 0 ? (zh ? `已保留 ${result.remainingDataPaths.length} 处` : `kept ${result.remainingDataPaths.length} locations`) : undefined), styler))

    write('')
    write(`  ${styler.green('✓')} ${zh ? '卸载完成' : 'Uninstall complete'}`)
    if (result.remainingDataPaths.length > 0) {
      write(`  ${zh ? '保留的个人记忆数据' : 'Preserved personal memory data'}：`)
      for (const p of result.remainingDataPaths) write(`    - ${p}`)
    }
    if (result.manual.length || result.unregistered.length) {
      write(`  ${zh ? '需人工确认的平台配置' : 'Platform configs needing manual review'}：${[...result.manual, ...result.unregistered].join(', ')}`)
    }
    for (const warning of result.warnings) write(`  ${styler.yellow('!')} ${warning}`)
    write(`  ${zh ? '重新安装' : 'Reinstall'}：npx -y @hongmaple0820/scale-engine@latest install --project`)
    for (const line of renderBrandFooter(lang, styler)) write(line)
    return { uninstalled: true, purged: purgeData, result }
  } catch (error) {
    if (isCliCancelledError(error)) {
      write(cancellationMessage(lang))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { uninstalled: false, purged: false, cancelled: true, interrupted: true }
    }
    throw error
  } finally {
    if (ownsSession) session.rl.close()
  }
}

export const uninstallCommand = defineCommand({
  meta: { name: 'uninstall', description: 'Remove the SCALE footprint from a project (manifest-driven; keeps personal memory data by default)' },
  args: {
    exec: { type: 'boolean', default: false, description: 'Execute uninstall without prompting (legacy flag; interactive TTY prompts by default)' },
    yes: { type: 'boolean', default: false, description: 'Non-interactive confirmation; stdout is pure JSON' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview only; never delete or modify files' },
    'purge-data': { type: 'boolean', default: false, description: 'Also delete personal memory data (requires double confirmation; non-TTY requires --yes)' },
    dir: { type: 'string', default: '', description: 'Project directory (switches to project uninstall when explicitly provided)' },
    'keep-evidence': { type: 'boolean', default: true, description: 'Archive evidence/specs/config into scale-archive-<date>.tar.gz before removing .scale (default true; --no-keep-evidence to skip)' },
    global: { type: 'boolean', default: false, description: 'Uninstall SCALE global standards/hooks/MCP/plugins from user home instead of project' },
    agents: { type: 'string', default: '', description: 'Comma-separated global agent ids (with --global)' },
    all: { type: 'boolean', default: false, description: 'Target all supported global agents (with --global)' },
    'purge-custom': { type: 'boolean', default: false, description: 'Also delete ~/.scale/custom-standards/ (with --global; double confirmation)' },
    'purge-vault': { type: 'boolean', default: false, description: 'Also securely wipe ~/.scale/vault.enc.json and salt (with --global; requires --yes or DELETE confirmation)' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
    lang: { type: 'string', description: 'Output language zh/en' },
  },
  async run({ args }) {
    if (args.global) {
      await runGlobalUninstallCli(args)
      return
    }
    const lang = String(args.lang ?? '').trim().toLowerCase() === 'en' ? 'en' : 'zh'
    const zh = lang === 'zh'
    const explicitDir = String(args.dir ?? '').trim()
    const projectDir = explicitDir || '.'
    const keepEvidence = args['keep-evidence'] !== false
    const machineOutput = Boolean(args.json) || Boolean(args.yes) || !isInteractiveTty()

    if (!explicitDir && !args.exec && !args['dry-run'] && !machineOutput) {
      const session = createCliPromptSession(process.stdin, process.stdout)
      let scope: 'global' | 'project' = 'global'
      try {
        scope = await askCliSelect<'global' | 'project'>(session, {
          title: zh ? '请选择卸载范围' : 'Choose uninstall scope',
          lang,
          defaultValue: 'global',
          choices: [
            { value: 'global', label: zh ? '全局卸载（移除各 AI 宿主规范 / Hooks / MCP / 插件）' : 'Global uninstall (agent rules / hooks / MCP / plugins)', hint: zh ? '默认保留 ~/.scale 个人记忆与自定义规范' : 'Keeps ~/.scale personal data by default' },
            { value: 'project', label: zh ? '当前项目卸载（清理 .scale 与 AGENTS.md 段落）' : 'Project uninstall (clean .scale & AGENTS.md section)', hint: zh ? '默认归档 evidence/specs 并保留记忆' : 'Archives evidence/specs and keeps memory by default' },
          ],
        })
      } catch (error) {
        if (isCliCancelledError(error)) {
          console.error(cancellationMessage(lang))
          process.exitCode = 130
          return
        }
        throw error
      } finally {
        session.rl.close()
      }
      if (scope === 'global') {
        await runGlobalUninstallCli({ ...args, global: true })
        return
      }
    }

    if (args['dry-run']) {
      const plan = buildProjectUninstallPlan(projectDir, { keepEvidence })
      if (machineOutput) {
        console.log(JSON.stringify({ ...plan, dryRun: true }, null, 2))
        return
      }
      const styler = createCliStyler(process.stdout)
      for (const line of renderBrandBanner({ lang, styler, subtitle: zh ? '卸载预览（不修改任何文件）' : 'Uninstall preview (read-only)' })) console.log(line)
      renderProjectPlan(plan, lang, line => console.log(line ?? ''))
      for (const line of renderBrandFooter(lang, styler)) console.log(line)
      return
    }

    if (machineOutput) {
      const plan = buildProjectUninstallPlan(projectDir, { keepEvidence })
      const shouldExecute = Boolean(args.exec || args.yes)
      if (!shouldExecute) {
        console.log(JSON.stringify({ ...plan, dryRun: true }, null, 2))
        return
      }
      const warnings: string[] = []
      let purgeData = Boolean(args['purge-data'])
      if (purgeData && !args.yes) {
        purgeData = false
        warnings.push('清除个人记忆数据需要显式 --yes；已改为保留数据。')
      }
      const result = executeProjectUninstall(plan, { purgeData })
      result.warnings.push(...warnings)
      console.log(JSON.stringify(result, null, 2))
      if (!result.ok) process.exitCode = 1
      return
    }

    if (args.exec) {
      // 兼容旧版 `scale uninstall --exec`：显式执行但仍是人类可读输出（TTY）。
      const styler = createCliStyler(process.stdout)
      for (const line of renderBrandBanner({ lang, styler, subtitle: zh ? '安全卸载（默认保留个人记忆数据）' : 'Safe uninstall (keeps personal memory data by default)' })) console.log(line)
      const plan = buildProjectUninstallPlan(projectDir, { keepEvidence })
      renderProjectPlan(plan, lang, line => console.log(line ?? ''))
      const purgeData = Boolean(args['purge-data'])
      const result = executeProjectUninstall(plan, { purgeData })
      console.log(zh ? '\n卸载完成。' : '\nUninstall complete.')
      if (result.remainingDataPaths.length) console.log(`${zh ? '保留数据' : 'Preserved data'}: ${result.remainingDataPaths.join(', ')}`)
      for (const line of renderBrandFooter(lang, styler)) console.log(line)
      if (!result.ok) process.exitCode = 1
      return
    }

    const result = await runInteractiveUninstallFlow({ lang, projectDir, keepEvidence })
    if (result.interrupted) process.exitCode = 130
  },
})

function collectGlobalPersonalData(homeDir: string): string[] {
  return [
    join(homeDir, '.scale', 'memory-hub.json'),
    join(homeDir, '.scale', 'evolution'),
    join(homeDir, '.scale', 'custom-standards'),
    join(homeDir, '.scale', 'security'),
    join(homeDir, '.scale', 'vault.enc.json'),
    join(homeDir, '.scale', '.vault.salt'),
    join(homeDir, '.scale', '.vault.key.dpapi'),
  ].filter(path => existsSync(path))
}

/** 安全覆写并删除全局加密凭据库与盐值文件（仅在显式 --purge-vault 且二次确认后调用）。 */
export function purgeGlobalVaultFiles(homeDir: string = homedir()): string[] {
  const candidates = [
    join(homeDir, '.scale', 'vault.enc.json'),
    join(homeDir, '.scale', '.vault.salt'),
    join(homeDir, '.scale', '.vault.key.dpapi'),
  ]
  const purged: string[] = []
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const size = Math.max(64, Math.min(statSync(file).size, 1024 * 1024))
      writeFileSync(file, Buffer.alloc(size, 0))
    } catch {
      // best-effort zero-fill overwrite before removal
    }
    try {
      rmSync(file, { force: true })
      purged.push(file)
    } catch {
      // best-effort removal
    }
  }
  return purged
}

/** 清理全局临时隔离检疫区（~/.scale/quarantine）。 */
export function cleanGlobalQuarantineDir(homeDir: string = homedir()): boolean {
  const quarantineRoot = getQuarantineRoot(homeDir)
  if (!existsSync(quarantineRoot)) return false
  try {
    rmSync(quarantineRoot, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

function renderGlobalPlan(plan: GlobalUninstallPlan, lang: 'zh' | 'en', write: (line?: string) => void, preservedDataPaths: string[]): void {
  const zh = lang === 'zh'
  write(zh ? `\nSCALE 全局卸载${plan.dryRun ? '计划（dry-run，--exec 执行）' : '结果'}:` : `\nSCALE global uninstall${plan.dryRun ? ' plan (dry-run; use --exec)' : ' result'}:`)
  if (plan.removals.length > 0) {
    write(zh ? '\n  将移除的 SCALE 文件/目录:' : '\n  SCALE files/directories to remove:')
    for (const item of plan.removals) write(`    - [${item.agentId}] ${item.path} — ${item.summary}`)
  }
  if (plan.strips.length > 0) {
    write(zh ? '\n  将精准摘除的配置项与段落（保留原文件）:' : '\n  Config entries/sections to strip (files kept):')
    for (const item of plan.strips) write(`    - [${item.agentId}] ${item.path} — ${item.summary}`)
  }
  if (plan.preservedUserItems.length > 0) {
    write(zh ? '\n  将保留的用户自有配置:' : '\n  User-owned items preserved:')
    for (const kept of plan.preservedUserItems) write(`    - ${kept}`)
  }
  if (preservedDataPaths.length > 0) {
    write(zh ? '\n  默认保留的个人记忆/自定义数据:' : '\n  Personal memory/custom data kept by default:')
    for (const p of preservedDataPaths) write(`    - ${p}`)
  }
  if (plan.postCommands.length > 0) {
    write(zh ? '\n  可选后续命令:' : '\n  Optional follow-up commands:')
    for (const cmd of plan.postCommands) write(`    - ${cmd}`)
  }
  if (plan.removals.length === 0 && plan.strips.length === 0) {
    write(zh ? '\n  未发现可移除的 SCALE 全局资产。' : '\n  No SCALE global assets found.')
  }
}

/** 执行全局卸载 CLI（支持交互式复用外层 session 或非交互 JSON）。 */
export async function runGlobalUninstallCli(args: Record<string, unknown>): Promise<void> {
  const lang = String(args.lang ?? '').trim().toLowerCase() === 'en' ? 'en' : 'zh'
  const zh = lang === 'zh'
  const agents = String(args.agents ?? '')
    .split(/[\n,]/)
    .map(item => item.trim())
    .filter(Boolean)
  const homeDir = typeof args.homeDir === 'string' && args.homeDir.trim() ? resolve(args.homeDir) : homedir()
  const output = (args.output as NodeJS.WritableStream | undefined) ?? process.stdout
  const externalSession = args.session as CliPromptSession | undefined
  const machineOutput = Boolean(args.json) || Boolean(args.yes) || (!externalSession && !isInteractiveTty())
  const styler = createCliStyler(output)
  const write = (line = '') => output.write(`${line}\n`)
  const preservedDataPaths = collectGlobalPersonalData(homeDir)
  const wantPurgeCustom = Boolean(args['purge-custom'])
  const wantPurgeVault = Boolean(args['purge-vault'])
  const dryRunFlag = Boolean(args['dry-run'])
  const executeFlag = Boolean(args.exec || args.yes)

  if (dryRunFlag || (machineOutput && !executeFlag)) {
    const plan = planGlobalAgentUninstall({
      homeDir,
      agents: agents.length > 0 ? agents : undefined,
      all: Boolean(args.all),
      purgeCustom: wantPurgeCustom,
    })
    if (machineOutput) {
      console.log(JSON.stringify({ ...plan, preservedDataPaths, vaultPreserved: !wantPurgeVault }, null, 2))
      return
    }
    for (const line of renderBrandBanner({ lang, styler, subtitle: zh ? '全局卸载预览（不修改任何文件）' : 'Global uninstall preview (read-only)' })) write(line)
    renderGlobalPlan(plan, lang, write, preservedDataPaths)
    for (const line of renderBrandFooter(lang, styler)) write(line)
    return
  }

  if (machineOutput) {
    let purgeCustom = wantPurgeCustom
    let purgeVault = wantPurgeVault
    const warnings: string[] = []
    if (purgeCustom && !args.yes) {
      purgeCustom = false
      warnings.push('清除个人自定义规范需要显式 --yes；已改为保留数据。')
    }
    if (purgeVault && !args.yes) {
      purgeVault = false
      warnings.push('彻底清除加密凭据库需要显式 --yes；已改为保留 ~/.scale/vault.enc.json。')
    }
    const result = executeGlobalAgentUninstall({
      homeDir,
      agents: agents.length > 0 ? agents : undefined,
      all: Boolean(args.all),
      purgeCustom,
      dryRun: false,
    })
    const quarantineCleaned = cleanGlobalQuarantineDir(homeDir)
    const purgedVaultFiles = purgeVault ? purgeGlobalVaultFiles(homeDir) : []
    const remainingPreserved = collectGlobalPersonalData(homeDir)
    console.log(JSON.stringify({
      ...result,
      quarantineCleaned,
      purgedVaultFiles,
      preservedDataPaths: remainingPreserved,
      warnings,
    }, null, 2))
    if (!result.ok) process.exitCode = 1
    return
  }

  // TTY 交互 / --exec：预览 → 确认 → （可选二次确认清除自定义数据/凭据库）→ 执行 → 总结。
  for (const line of renderBrandBanner({
    lang,
    styler,
    subtitle: zh ? '全局卸载向导（默认保留个人数据与加密凭据库）' : 'Global uninstall (keeps personal data & vault by default)',
  })) write(line)
  const plan = planGlobalAgentUninstall({
    homeDir,
    agents: agents.length > 0 ? agents : undefined,
    all: Boolean(args.all),
    purgeCustom: false,
  })
  renderGlobalPlan(plan, lang, write, preservedDataPaths)
  if (plan.removals.length === 0 && plan.strips.length === 0) {
    for (const line of renderBrandFooter(lang, styler)) write(line)
    return
  }

  let purgeCustom = false
  let purgeVault = false
  if (!args.exec) {
    const ownsSession = !externalSession
    const session = externalSession ?? createCliPromptSession(process.stdin, output)
    try {
      const confirm = await askCliConfirm(session, { title: zh ? '确认执行全局卸载？' : 'Proceed with global uninstall?', defaultValue: false, lang })
      if (!confirm) {
        write(styler.yellow(zh ? '  已取消卸载，未做任何改动。' : '  Uninstall cancelled; nothing changed.'))
        for (const line of renderBrandFooter(lang, styler)) write(line)
        return
      }
      if (wantPurgeCustom && preservedDataPaths.some(p => p.includes('custom-standards'))) {
        const ans = await askCliConfirm(session, { title: zh ? '同时删除个人自定义规范目录？' : 'Also delete the personal custom standards directory?', defaultValue: false, lang })
        if (ans) {
          const typed = await askCliText(session, { title: zh ? '请输入 DELETE 确认删除' : 'Type DELETE to confirm', lang })
          purgeCustom = typed.trim().toUpperCase() === 'DELETE'
          if (!purgeCustom) write(styler.yellow(zh ? '  确认文本不匹配，已改为保留。' : '  Confirmation did not match; keeping data.'))
        }
      }
      if (wantPurgeVault && preservedDataPaths.some(p => p.includes('vault.enc.json'))) {
        const ans = await askCliConfirm(session, { title: zh ? '同时永久覆写擦除全局加密凭据库（不可恢复）？' : 'Also securely wipe the global encrypted CredentialVault (irreversible)?', defaultValue: false, lang })
        if (ans) {
          const typed = await askCliText(session, { title: zh ? '请输入 DELETE 确认永久擦除加密凭据库' : 'Type DELETE to confirm wiping the encrypted vault', lang })
          purgeVault = typed.trim().toUpperCase() === 'DELETE'
          if (!purgeVault) write(styler.yellow(zh ? '  确认文本不匹配，已保留加密凭据库。' : '  Confirmation did not match; keeping encrypted vault.'))
        }
      }
    } catch (error) {
      if (isCliCancelledError(error)) {
        write(cancellationMessage(lang))
        process.exitCode = 130
        return
      }
      throw error
    } finally {
      if (ownsSession) session.rl.close()
    }
  } else {
    if (wantPurgeCustom) purgeCustom = true
    if (wantPurgeVault && Boolean(args.yes)) purgeVault = true
  }

  const result = executeGlobalAgentUninstall({
    homeDir,
    agents: agents.length > 0 ? agents : undefined,
    all: Boolean(args.all),
    purgeCustom,
    dryRun: false,
  })
  const quarantineCleaned = cleanGlobalQuarantineDir(homeDir)
  const purgedVaultFiles = purgeVault ? purgeGlobalVaultFiles(homeDir) : []
  if (result.removals.length === 0 && result.strips.length === 0) {
    write(zh ? '\n  未发现可移除的 SCALE 全局资产。' : '\n  No SCALE global assets found.')
  } else {
    write(`\n${zh ? '全局卸载完成' : 'Global uninstall complete'}（${zh ? '执行' : 'applied'} ${result.appliedCount} ${zh ? '项，错误' : ', errors'} ${result.errors.length}）`)
    if (quarantineCleaned) write(zh ? '  ✓ 已清理临时隔离检疫区 (~/.scale/quarantine)' : '  ✓ Cleaned temporary quarantine directory (~/.scale/quarantine)')
    if (purgedVaultFiles.length > 0) write(zh ? `  ! 已安全覆写并移除 ${purgedVaultFiles.length} 个加密凭据库文件` : `  ! Securely wiped ${purgedVaultFiles.length} encrypted vault file(s)`)
    for (const err of result.errors) write(`  [ERROR] ${err}`)
  }
  for (const line of renderBrandFooter(lang, styler)) write(line)
  if (!result.ok) process.exitCode = 1
}
