// SCALE Engine — Update & Auto-Update CLI Commands
// 提供 scale update（交互式默认）以及 status | check | apply | auto 子命令

import { defineCommand } from 'citty'
import {
  applyScaleEngineUpdate,
  checkScaleEngineUpdate,
  detectScaleInstallMode,
  maybeRunAutoUpdate,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
  type ExecUpdateRunner,
  type ScaleCheckIntervalHours,
  type ScaleUpdateApplyResult,
  type ScaleUpdateChannel,
  type ScaleUpdateCheckResult,
  type ScaleUpdateSource,
} from '../standards/GlobalLifecycleManager.js'
import { resolveScalePackageRoot } from '../standards/GlobalStandardsManager.js'
import { SCALE_ENGINE_VERSION } from '../version.js'
import {
  askCliConfirm,
  createCliPromptSession,
  createCliSpinner,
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

function parseChannel(value: unknown): ScaleUpdateChannel | undefined {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'stable' || s === 'beta') return s
  return undefined
}

function parseSource(value: unknown): ScaleUpdateSource | undefined {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'npm' || s === 'github-release') return s
  return undefined
}

function parseApplySource(value: unknown): ScaleUpdateSource | 'archive' | undefined {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'npm' || s === 'github-release' || s === 'archive') return s
  return undefined
}

function parseBoolToggle(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'on' || s === 'true' || s === '1') return true
  if (s === 'off' || s === 'false' || s === '0') return false
  return undefined
}

function parseInterval(value: unknown): ScaleCheckIntervalHours | undefined {
  const n = Number(value)
  if (n === 6 || n === 24 || n === 168) return n
  return undefined
}

export interface InteractiveUpdateOptions {
  lang?: 'zh' | 'en'
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  homeDir?: string
  packageRoot?: string
  channel?: ScaleUpdateChannel
  source?: ScaleUpdateSource
  fetchImpl?: typeof fetch
  execImpl?: ExecUpdateRunner
  /** 复用外层交互中心创建的会话（例如无参数 hub）。 */
  session?: CliPromptSession
}

export interface InteractiveUpdateResult {
  updated: boolean
  cancelled?: boolean
  interrupted?: boolean
  check?: ScaleUpdateCheckResult
  apply?: ScaleUpdateApplyResult
}

/** 交互式更新：当前版本 → 最新版本预览，确认后执行并总结同步内容。 */
export async function runInteractiveUpdateFlow(options: InteractiveUpdateOptions = {}): Promise<InteractiveUpdateResult> {
  const output = options.output ?? process.stdout
  const input = options.input ?? process.stdin
  const lang = options.lang ?? 'zh'
  const zh = lang === 'zh'
  const styler = createCliStyler(output)
  const write = (line = '') => output.write(`${line}\n`)
  const ownsSession = !options.session
  const session = options.session ?? createCliPromptSession(input, output)

  try {
    for (const line of renderBrandBanner({
      lang,
      styler,
      subtitle: zh ? '检查更新并同步已接入 Agent' : 'Check for updates and sync connected agents',
    })) write(line)

    write(renderStepHeading(1, 3, zh ? '检查当前版本与远端最新版本' : 'Check installed vs latest version', styler))
    const checkSpinner = createCliSpinner(zh ? '正在查询远端最新版本' : 'Checking remote registry for latest version', output)
    const check = await checkScaleEngineUpdate({
      homeDir: options.homeDir,
      packageRoot: options.packageRoot,
      channel: options.channel,
      source: options.source,
      force: true,
      fetchImpl: options.fetchImpl,
    })
    if (check.offline) checkSpinner.warn(zh ? '离线' : 'offline')
    else checkSpinner.succeed(check.latestVersion ? `v${check.latestVersion}` : undefined)
    write(`  ${zh ? '当前版本' : 'Installed'}   v${check.currentVersion}`)
    write(`  ${zh ? '最新版本' : 'Latest'}      ${check.latestVersion ? `v${check.latestVersion}` : (zh ? '未知（离线或网络不可用）' : 'unknown (offline or unreachable)')}`)
    write(`  ${zh ? '安装形态' : 'Install'}     ${check.installMode}  ·  ${zh ? '来源' : 'source'} ${check.source}  ·  ${zh ? '渠道' : 'channel'} ${check.channel}`)
    write(`  ${zh ? '将同步' : 'Will sync'}   ${zh ? '全局规范/Hooks/MCP、10 平台插件、已接入 Agent 配置' : 'global standards/hooks/MCP, 10-platform plugins, connected agent configs'}`)
    write('')

    if (check.offline) {
      write(`  ${styler.yellow('!')} ${check.reason ?? (zh ? '离线，无法访问更新源' : 'Offline: update source unreachable')}`)
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { updated: false, check }
    }
    if (!check.updateAvailable) {
      write(`  ${styler.green('✓')} ${zh ? `已是最新版本：v${check.currentVersion}` : `Already up to date: v${check.currentVersion}`}`)
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { updated: false, check }
    }

    write(`  ${styler.cyan('↑')} ${zh ? `发现新版本：v${check.currentVersion} → v${check.latestVersion}` : `New release: v${check.currentVersion} → v${check.latestVersion}`}`)
    const confirm = await askCliConfirm(session, {
      title: zh ? '是否立即执行更新？' : 'Apply the update now?',
      message: zh
        ? `将执行 ${check.source === 'github-release' ? 'GitHub Release 离线更新' : 'npm 全局升级'} 并同步已接入 Agent。`
        : `This will run ${check.source === 'github-release' ? 'GitHub Release offline update' : 'npm global upgrade'} and re-sync connected agents.`,
      defaultValue: true,
      lang,
    })
    if (!confirm) {
      write(styler.yellow(zh ? '  已取消更新，未做任何改动。' : '  Update cancelled; nothing changed.'))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { updated: false, cancelled: true, check }
    }

    write('')
    write(renderStepHeading(2, 3, zh ? '执行更新并同步运行时' : 'Apply update and sync runtimes', styler))
    const applySpinner = createCliSpinner(zh ? '正在升级并同步已接入宿主' : 'Upgrading and syncing connected hosts', output)
    const apply = await applyScaleEngineUpdate({
      homeDir: options.homeDir,
      packageRoot: options.packageRoot,
      channel: options.channel,
      source: options.source,
      dryRun: false,
      fetchImpl: options.fetchImpl,
      execImpl: options.execImpl,
    })
    const applied = apply.applied
    if (applied) applySpinner.succeed(apply.targetVersion ? `v${apply.targetVersion}` : undefined)
    else applySpinner.warn(apply.blockedByDevLink ? (zh ? '已保护' : 'protected') : (zh ? '未变更' : 'skipped'))
    write(renderCliStep(1, 2, zh ? `升级 CLI 到 v${apply.targetVersion ?? check.latestVersion ?? '?'}` : `Upgrade CLI to v${apply.targetVersion ?? check.latestVersion ?? '?'}`, applied ? 'done' : 'warn', apply.blockedByDevLink ? (zh ? '受保护的本地链接模式' : 'protected dev link') : apply.reason, styler))
    const synced = apply.syncReport
    write(renderCliStep(2, 2, zh ? '同步全局规范与插件' : 'Sync global standards & plugins', applied ? 'done' : 'skip', synced ? `${synced.syncedCount}/${synced.totalSelected} agents${apply.pluginUpdate ? ` · ${apply.pluginUpdate.updatedCount} plugins` : ''}` : undefined, styler))

    write('')
    write(renderStepHeading(3, 3, zh ? '更新结果' : 'Result', styler))
    if (apply.blockedByDevLink) {
      write(`  ${styler.yellow('!')} ${apply.reason ?? (zh ? '本地源码链接模式已阻止覆盖' : 'Blocked by npm-link-dev guard')}`)
    } else if (applied) {
      write(`  ${styler.green('✓')} ${zh ? `已更新：v${apply.currentVersion} → v${apply.targetVersion ?? '?'}` : `Updated: v${apply.currentVersion} → v${apply.targetVersion ?? '?'}`}`)
      if (synced) write(`  ${zh ? '已同步 Agent' : 'Agents synced'}：${synced.syncedCount}/${synced.totalSelected}`)
      if (apply.pluginUpdate) write(`  ${zh ? '已更新插件' : 'Plugins updated'}：${apply.pluginUpdate.updatedCount}`)
      if (apply.securityAutoHealed?.length) {
        write(`  ${zh ? '安全 L1 静默自愈' : 'Security L1 self-heal'}：${apply.securityAutoHealed.join(', ')}`)
      }
    } else {
      write(`  ${styler.yellow('!')} ${apply.reason ?? (zh ? '未执行更新' : 'No update applied')}`)
    }
    if (check.installMode === 'npx-ephemeral') {
      write(`  ${zh ? '提示' : 'Tip'}：npx 临时运行不会改动全局环境，下次可直接使用 npx -y @hongmaple0820/scale-engine@latest`)
    }
    for (const line of renderBrandFooter(lang, styler)) write(line)
    return { updated: applied, check, apply }
  } catch (error) {
    if (isCliCancelledError(error)) {
      write(cancellationMessage(lang))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { updated: false, cancelled: true, interrupted: true }
    }
    throw error
  } finally {
    if (ownsSession) session.rl.close()
  }
}

const statusSubCommand = defineCommand({
  meta: { name: 'status', description: 'Show current version, install mode, and auto-update policy' },
  args: {
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  run({ args }) {
    const packageRoot = resolveScalePackageRoot()
    const installMode = detectScaleInstallMode(packageRoot)
    const policy = readUpdatePolicy()
    const recentAudits = readLifecycleAuditLog().slice(0, 10)
    const payload = {
      currentVersion: SCALE_ENGINE_VERSION,
      installMode,
      policy,
      recentAudits,
    }
    if (args.json || !isInteractiveTty()) {
      console.log(JSON.stringify(payload, null, 2))
      return
    }
    console.log(`SCALE Engine v${SCALE_ENGINE_VERSION} (${installMode})`)
    console.log(`  Auto-check: ${policy.autoCheck ? 'on' : 'off'} | Auto-apply: ${policy.autoApply ? 'on' : 'off'}`)
    console.log(`  Channel: ${policy.channel} | Interval: every ${policy.checkIntervalHours}h`)
    if (policy.latestVersion) console.log(`  Last known latest: v${policy.latestVersion} (${policy.lastCheckedAt ?? '-'})`)
  },
})

const checkSubCommand = defineCommand({
  meta: { name: 'check', description: 'Check npm registry or GitHub Releases for newer versions of SCALE Engine' },
  args: {
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release' },
    force: { type: 'boolean', default: false, description: 'Bypass interval cache and query registry now' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  async run({ args }) {
    const result = await checkScaleEngineUpdate({
      channel: parseChannel(args.channel),
      source: parseSource(args.source),
      force: Boolean(args.force),
    })
    if (args.json || !isInteractiveTty()) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    console.log(`Current: v${result.currentVersion} (${result.installMode}, channel=${result.channel})`)
    if (result.offline) {
      console.log(`Offline: ${result.reason}`)
      return
    }
    console.log(`Latest: v${result.latestVersion ?? 'unknown'}${result.fromCache ? ' (cached)' : ''}`)
    console.log(result.updateAvailable ? 'Update available: run `scale update apply --confirm`' : 'Already up to date.')
  },
})

const applySubCommand = defineCommand({
  meta: { name: 'apply', description: 'Preview or apply a SCALE Engine update and re-sync connected agents' },
  args: {
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release | archive' },
    archive: { type: 'string', description: 'Local offline release archive path (.zip)' },
    sha256: { type: 'string', description: 'Expected SHA-256 hex digest for archive' },
    confirm: { type: 'boolean', default: false, description: 'Execute global update (dry-run by default)' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  async run({ args }) {
    const result = await applyScaleEngineUpdate({
      channel: parseChannel(args.channel),
      source: parseApplySource(args.source),
      archivePath: typeof args.archive === 'string' && args.archive.trim() ? args.archive.trim() : undefined,
      expectedSha256: typeof args.sha256 === 'string' && args.sha256.trim() ? args.sha256.trim() : undefined,
      dryRun: !args.confirm,
    })
    if (args.json || !isInteractiveTty()) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    if (result.blockedByDevLink) {
      console.log(`[Protected] ${result.reason}`)
      return
    }
    if (result.dryRun) {
      console.log(`[Dry-run] ${result.reason}`)
      if (result.command) console.log(`Command: ${result.command}`)
      console.log('Re-run with --confirm to apply update and re-sync installed agents.')
      return
    }
    if (result.applied) {
      console.log(`Updated SCALE Engine: v${result.currentVersion} -> v${result.targetVersion}`)
      console.log(`Re-synced agents: ${result.syncReport?.syncedCount ?? 0}/${result.syncReport?.totalSelected ?? 0}`)
      if (result.securityAutoHealed?.length) {
        console.log(`Security L1 self-heal: ${result.securityAutoHealed.join(', ')}`)
      }
    } else {
      console.log(result.reason ?? 'No update applied.')
      if (!result.ok) process.exitCode = 1
    }
  },
})

const autoSubCommand = defineCommand({
  meta: { name: 'auto', description: 'Configure automatic update checking and background application policy' },
  args: {
    check: { type: 'string', description: 'Enable or disable automatic version check: on | off' },
    apply: { type: 'string', description: 'Enable or disable automatic upgrade (npm-global only): on | off' },
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release' },
    interval: { type: 'string', description: 'Check interval hours: 6 | 24 | 168' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  run({ args }) {
    const patch: Record<string, unknown> = {}
    const check = parseBoolToggle(args.check)
    const apply = parseBoolToggle(args.apply)
    const channel = parseChannel(args.channel)
    const source = parseSource(args.source)
    const interval = parseInterval(args.interval)
    if (check !== undefined) patch.autoCheck = check
    if (apply !== undefined) patch.autoApply = apply
    if (channel !== undefined) patch.channel = channel
    if (source !== undefined) patch.source = source
    if (interval !== undefined) patch.checkIntervalHours = interval

    const policy = Object.keys(patch).length > 0 ? saveUpdatePolicy(patch) : readUpdatePolicy()
    if (args.json || !isInteractiveTty()) {
      console.log(JSON.stringify(policy, null, 2))
      return
    }
    console.log('SCALE Auto-Update Policy:')
    console.log(`  Auto-check: ${policy.autoCheck ? 'on' : 'off'}`)
    console.log(`  Auto-apply: ${policy.autoApply ? 'on' : 'off'}`)
    console.log(`  Channel: ${policy.channel}`)
    console.log(`  Interval: ${policy.checkIntervalHours}h`)
  },
})

export const updateCommand = defineCommand({
  meta: { name: 'update', description: 'Check, apply, and configure automatic updates for SCALE Engine' },
  args: {
    'check-only': { type: 'boolean', default: false, description: 'Only check for updates and print JSON' },
    auto: { type: 'boolean', default: false, description: 'Run the configured auto-update cycle and print JSON' },
    yes: { type: 'boolean', default: false, description: 'Apply without prompting (machine-readable JSON)' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release' },
    lang: { type: 'string', description: 'Output language zh/en' },
  },
  subCommands: {
    status: statusSubCommand,
    check: checkSubCommand,
    apply: applySubCommand,
    auto: autoSubCommand,
  },
  async run({ args, rawArgs }) {
    // citty 会在子命令执行后继续调用父级 run，这里显式跳过子命令调用。
    const firstArg = (rawArgs ?? []).find(arg => !arg.startsWith('-'))
    if (firstArg && ['status', 'check', 'apply', 'auto'].includes(firstArg)) return

    const lang = String(args.lang ?? '').trim().toLowerCase() === 'en' ? 'en' : 'zh'
    const channel = parseChannel(args.channel)
    const source = parseSource(args.source)
    const machineOutput = Boolean(args.json) || Boolean(args.yes) || !isInteractiveTty()

    if (args.auto) {
      const result = await maybeRunAutoUpdate({})
      console.log(JSON.stringify(result, null, 2))
      return
    }

    if (machineOutput || args['check-only']) {
      // R7：--check-only / 非 TTY 保持纯 JSON，不输出横幅、动画或提问。
      const check = await checkScaleEngineUpdate({ channel, source, force: true })
      if (args.yes && check.updateAvailable) {
        const apply = await applyScaleEngineUpdate({ channel, source, dryRun: false })
        console.log(JSON.stringify({ ...check, apply, updated: apply.applied }, null, 2))
        if (!apply.ok) process.exitCode = 1
        return
      }
      console.log(JSON.stringify(check, null, 2))
      if (!check.ok) process.exitCode = 1
      return
    }

    const result = await runInteractiveUpdateFlow({ lang, channel, source })
    if (result.interrupted) process.exitCode = 130
    else if (result.apply && !result.apply.ok) process.exitCode = 1
  },
})
