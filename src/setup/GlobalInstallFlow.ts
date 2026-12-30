/**
 * SCALE Engine 纯全局默认安装向导（交互式 TTY + 非交互 JSON 双模式）。
 * 目标：在任意目录执行 `scale install` / `npx -y @hongmaple0820/scale-engine@latest install`
 * 即可一键完成全局工程规范、共享 Skills、Hooks/MCP 与 10 大原生平台插件的探测、预览与同步；
 * 单项目 `.scale/` 治理通过显式 `--project` / `--dir <path>` 或 `scale init` 触发。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { selectTargetGlobalAgents } from '../adapters/GlobalAgentRegistry.js'
import {
  cancellationMessage,
  createCliStyler,
  renderBrandBanner,
  renderBrandFooter,
  renderSectionBox,
  renderStepHeading,
} from '../cli/CliBrand.js'
import {
  askCliConfirm,
  askCliMultiSelect,
  askCliSelect,
  createCliSpinner,
  createCliPromptSession,
  isCliCancelledError,
  type CliChoice,
  type CliPromptSession,
} from '../cli/CliUx.js'
import {
  inspectAllPlatformPlugins,
  installDetectedOrAllPlugins,
  type BatchPluginInstallResult,
} from '../plugins/PluginLifecycleManager.js'
import { PLATFORM_PLUGIN_SPECS, normalizePluginPlatform, type PluginPlatformId } from '../plugins/PluginRegistry.js'
import { detectScaleInstallMode } from '../standards/GlobalLifecycleManager.js'
import {
  resolveScalePackageRoot,
  syncGlobalStandards,
  type GlobalSyncReport,
} from '../standards/GlobalStandardsManager.js'
import { ensureEvolutionDirs } from '../standards/StandardsEvolution.js'

export type GlobalPluginSyncMode = 'portable' | 'shared' | 'standards-only'

export interface GlobalInstallFlowOptions {
  lang?: 'zh' | 'en'
  explicitLang?: boolean
  homeDir?: string
  agents?: string[]
  all?: boolean
  dryRun?: boolean
  pluginMode?: GlobalPluginSyncMode
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  session?: CliPromptSession
  syncImpl?: typeof syncGlobalStandards
  installPluginsImpl?: typeof installDetectedOrAllPlugins
  ensureDirsImpl?: typeof ensureEvolutionDirs
}

export interface GlobalInstallFlowResult {
  ok: boolean
  scope: 'global'
  cancelled?: boolean
  interrupted?: boolean
  dryRun: boolean
  lang: 'zh' | 'en'
  pluginMode: GlobalPluginSyncMode
  selectedAgents: string[]
  syncReport?: GlobalSyncReport
  pluginReport?: BatchPluginInstallResult
}

const DEFAULT_FALLBACK_AGENTS = ['antigravity', 'claude-code', 'codex', 'cursor'] as const
const VALID_PLUGIN_IDS = new Set<string>(PLATFORM_PLUGIN_SPECS.map(spec => spec.id))

/** 交互式全局安装向导：品牌卡片 → 环境探测与语言 → 宿主多选与插件模式 → 变更预览 → 分步同步。 */
export async function runInteractiveGlobalInstallFlow(
  options: GlobalInstallFlowOptions = {},
): Promise<GlobalInstallFlowResult> {
  const output = options.output ?? process.stdout
  const input = options.input ?? process.stdin
  const homeDir = options.homeDir ?? homedir()
  const styler = createCliStyler(output)
  const write = (line = '') => output.write(`${line}\n`)
  const ownsSession = !options.session
  const session = options.session ?? createCliPromptSession(input, output)
  const syncFn = options.syncImpl ?? syncGlobalStandards
  const installPluginsFn = options.installPluginsImpl ?? installDetectedOrAllPlugins
  const ensureDirsFn = options.ensureDirsImpl ?? ensureEvolutionDirs
  let lang: 'zh' | 'en' = options.lang ?? 'zh'
  let pluginMode: GlobalPluginSyncMode = options.pluginMode ?? 'shared'

  try {
    const zhInit = lang !== 'en'
    for (const line of renderBrandBanner({
      lang,
      styler,
      subtitle: zhInit ? '全局一键安装向导（任意目录可执行）' : 'Global one-step installer (run from any directory)',
      scopeNote: zhInit
        ? '安装作用域：纯全局用户级（~/.scale 与各 AI 宿主目录），不会改动当前项目目录'
        : 'Scope: User-global (~/.scale and AI host configs); current project dir is untouched',
    })) write(line)

    const installMode = detectScaleInstallMode(resolveScalePackageRoot())
    const allAgents = selectTargetGlobalAgents({ all: true, homeDir })
    const detectedAgents = allAgents.filter(item => item.detectedDir !== null)
    const fleet = inspectAllPlatformPlugins({ homeDir })
    const detectedPlugins = fleet.platforms.filter(p => p.detected)

    write(renderStepHeading(1, 4, zhInit ? '探测本机环境与选择语言' : 'Inspect host environment & language', styler))
    write(`  ${styler.dim(zhInit ? '运行环境' : 'Runtime')}   ${process.platform}-${process.arch} · Node ${process.versions.node} · ${installMode}`)
    write(`  ${styler.dim(zhInit ? '已探测宿主' : 'Detected')}  ${detectedAgents.length}/${allAgents.length} Agents · ${detectedPlugins.length}/${fleet.summary.total} ${zhInit ? '原生插件平台' : 'plugin platforms'}`)

    if (!options.explicitLang) {
      lang = await askCliSelect(session, {
        title: zhInit ? '选择界面语言 / Choose language' : 'Choose language',
        lang,
        defaultValue: lang,
        choices: [
          { value: 'zh', label: '简体中文', hint: '中文向导、工程规范与提示信息' },
          { value: 'en', label: 'English', hint: 'English wizard, standards and guidance' },
        ],
      })
    }
    const zh = lang !== 'en'

    write(renderStepHeading(2, 4, zh ? '选择目标 AI 宿主与插件模式' : 'Select AI hosts & plugin mode', styler))
    const selectedAgents = await resolveTargetAgents(session, options, allAgents, detectedAgents, lang)
    const useAllAgents = Boolean(options.all) || selectedAgents.length === allAgents.length
    if (!options.pluginMode) {
      pluginMode = await askCliSelect<GlobalPluginSyncMode>(session, {
        title: zh ? '选择宿主插件安装模式' : 'Choose host plugin mode',
        lang,
        defaultValue: 'shared',
        choices: [
          { value: 'shared', label: zh ? '共享全局内核（省空间推荐）' : 'Shared global kernel (recommended)', hint: zh ? '薄壳指向 ~/.scale/kernel/runtime.json，多宿主零重复拷贝' : 'Thin shell bridged to ~/.scale/kernel/runtime.json; zero duplicate copies' },
          { value: 'portable', label: zh ? '断网独立模式（离线便携）' : 'Portable offline plugins', hint: zh ? '每个宿主内嵌独立运行时，适合断网或无全局 CLI 环境' : 'Bundles standalone runtime per host for air-gapped environments' },
          { value: 'standards-only', label: zh ? '仅同步全局规范与 Skills' : 'Standards & shared skills only', hint: zh ? '暂不安装原生宿主插件包' : 'Skip installing native host plugin bundles' },
        ],
      })
    }

    const previewReport = syncFn({
      homeDir,
      all: useAllAgents,
      agents: useAllAgents ? undefined : selectedAgents,
      dryRun: true,
    })
    const pluginTargets = resolvePluginTargets(selectedAgents, useAllAgents, detectedPlugins.map(p => p.id))

    write('')
    write(renderStepHeading(3, 4, zh ? '变更预览与确认' : 'Review changes & confirm', styler))
    const previewLines = [
      `${zh ? '全局规范目录' : 'Global rules dir'}  : ${join(homeDir, '.scale', 'custom-standards')}`,
      `${zh ? '共享 Skills 目录' : 'Shared skills'}     : ${previewReport.sharedSkillsDir}`,
      `${zh ? '将同步宿主' : 'Agents to sync'}   : ${previewReport.totalSelected} (${previewReport.targets.map(t => t.id).slice(0, 8).join(', ')}${previewReport.targets.length > 8 ? '…' : ''})`,
      `${zh ? '原生插件同步' : 'Native plugins'}   : ${pluginMode === 'standards-only' ? (zh ? '跳过' : 'skipped') : `${pluginMode} · ${pluginTargets.length} (${pluginTargets.join(', ') || (zh ? '无匹配平台' : 'none')})`}`,
      `${zh ? '数据保护策略' : 'Data safety'}      : ${zh ? '幂等合并受管段落，绝不覆盖用户自定义规范与记忆' : 'Idempotent marker merge; preserves user rules & memory'}`,
    ]
    if (installMode === 'npx-ephemeral') {
      previewLines.push(`${zh ? '全局命令提示' : 'Global CLI tip'}   : npm install -g @hongmaple0820/scale-engine@latest`)
    }
    for (const line of renderSectionBox(zh ? '将执行以下全局变更' : 'Planned global changes', previewLines, styler)) {
      write(line)
    }

    if (options.dryRun) {
      write(styler.cyan(zh ? '\n  [dry-run] 预览完成，未写入任何文件。' : '\n  [dry-run] Preview complete; no files written.'))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { ok: true, scope: 'global', dryRun: true, lang, pluginMode, selectedAgents, syncReport: previewReport }
    }

    const confirmed = await askCliConfirm(session, {
      title: zh ? '确认开始全局安装？' : 'Proceed with global installation?',
      defaultValue: true,
      lang,
    })
    if (!confirmed) {
      write(styler.yellow(zh ? '  已取消安装，未做任何改动。' : '  Installation cancelled; nothing changed.'))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { ok: true, scope: 'global', cancelled: true, dryRun: false, lang, pluginMode, selectedAgents }
    }

    write('')
    write(renderStepHeading(4, 4, zh ? '正在执行全局安装' : 'Applying global installation', styler))
    const dirsSpinner = createCliSpinner(zh ? '初始化 ~/.scale 进化与配置目录' : 'Initializing ~/.scale directories', output)
    ensureDirsFn()
    dirsSpinner.succeed()

    const syncSpinner = createCliSpinner(zh ? `同步 ${previewReport.totalSelected} 个宿主全局规范与共享 Skills` : `Syncing ${previewReport.totalSelected} agents & shared skills`, output)
    const syncReport = syncFn({
      homeDir,
      all: useAllAgents,
      agents: useAllAgents ? undefined : selectedAgents,
      dryRun: false,
    })
    syncSpinner.succeed(`${syncReport.syncedCount}/${syncReport.totalSelected} agents`)

    let pluginReport: BatchPluginInstallResult | undefined
    if (pluginMode !== 'standards-only' && pluginTargets.length > 0) {
      const pluginSpinner = createCliSpinner(
        zh ? `安装/同步 ${pluginTargets.length} 个原生宿主插件 (${pluginMode})` : `Installing ${pluginTargets.length} native host plugins (${pluginMode})`,
        output,
      )
      pluginReport = installPluginsFn({
        homeDir,
        platforms: pluginTargets,
        mode: pluginMode,
        connectHost: true,
        apply: true,
      })
      pluginSpinner.succeed(`${pluginReport.results.length} platforms`)
    }

    write('')
    const summaryLines = [
      `${zh ? '安装结果' : 'Result'}           : ${syncReport.ok ? (zh ? '✓ 全局安装完成' : '✓ Global install complete') : (zh ? '! 部分项需关注' : '! Completed with warnings')}`,
      `${zh ? '已同步宿主' : 'Synced agents'}    : ${syncReport.syncedCount}/${syncReport.totalSelected}`,
      `${zh ? '原生插件' : 'Native plugins'}   : ${pluginReport ? `${pluginReport.results.length} (${pluginMode})` : (zh ? '已跳过' : 'skipped')}`,
      `${zh ? '共享 Skills' : 'Shared skills'}    : ${syncReport.sharedSkillsDir}`,
      `${zh ? '重启提示' : 'Restart note'}     : ${zh ? '如宿主正在运行，请重启一次以加载最新 Hooks/MCP/插件' : 'Restart running AI hosts once to load updated Hooks/MCP/plugins'}`,
    ]
    for (const line of renderSectionBox(zh ? '安装总结' : 'Install summary', summaryLines, styler)) {
      write(line)
    }

    write(`\n  ${styler.bold(zh ? '下一步常用命令' : 'Next commands')}:`)
    write(`    scale open               ${styler.dim(zh ? '打开本地 Unified Studio 可视化工作台' : 'Open the local Unified Studio dashboard')}`)
    write(`    scale doctor             ${styler.dim(zh ? '诊断本机运行时、插件与宿主就绪度' : 'Check host runtime, plugins and readiness')}`)
    write(`    scale install --project  ${styler.dim(zh ? '为当前仓库接入项目级 .scale 治理' : 'Add project-level .scale governance here')}`)
    write(`    scale update             ${styler.dim(zh ? '检查并更新到最新版本' : 'Check for and apply updates')}`)
    write(`    scale uninstall          ${styler.dim(zh ? '交互式安全卸载（默认保留个人数据）' : 'Safe interactive uninstall (keeps user data)')}`)
    for (const line of renderBrandFooter(lang, styler)) write(line)

    return { ok: syncReport.ok, scope: 'global', dryRun: false, lang, pluginMode, selectedAgents, syncReport, pluginReport }
  } catch (error) {
    if (isCliCancelledError(error)) {
      write(cancellationMessage(lang))
      for (const line of renderBrandFooter(lang, styler)) write(line)
      return { ok: false, scope: 'global', cancelled: true, interrupted: true, dryRun: Boolean(options.dryRun), lang, pluginMode, selectedAgents: [] }
    }
    throw error
  } finally {
    if (ownsSession) session.rl.close()
  }
}

async function resolveTargetAgents(
  session: CliPromptSession,
  options: GlobalInstallFlowOptions,
  allAgents: ReturnType<typeof selectTargetGlobalAgents>,
  detectedAgents: ReturnType<typeof selectTargetGlobalAgents>,
  lang: 'zh' | 'en',
): Promise<string[]> {
  if (options.all) return allAgents.map(item => item.spec.id)
  if (options.agents && options.agents.length > 0) return options.agents
  const zh = lang !== 'en'
  const choices: CliChoice[] = allAgents.map(item => ({
    value: item.spec.id,
    label: item.detectedDir ? `${item.spec.displayName} (${zh ? '已探测' : 'detected'})` : item.spec.displayName,
    hint: item.spec.id,
  }))
  const initialSelected = detectedAgents.length > 0
    ? detectedAgents.map(item => item.spec.id)
    : DEFAULT_FALLBACK_AGENTS.filter(id => allAgents.some(item => item.spec.id === id))
  const picked = await askCliMultiSelect(session, {
    title: zh ? '选择要同步全局规范与 MCP 的宿主' : 'Select AI hosts to sync globally',
    message: zh ? '已自动预选本机探测到的宿主' : 'Detected hosts are pre-selected',
    choices,
    initialSelected,
    allowAll: true,
    allowNone: false,
    lang,
  })
  if (picked.all) return allAgents.map(item => item.spec.id)
  return picked.values
}

function resolvePluginTargets(
  selectedAgents: string[],
  useAllAgents: boolean,
  detectedPluginIds: PluginPlatformId[],
): PluginPlatformId[] {
  if (useAllAgents) return PLATFORM_PLUGIN_SPECS.map(spec => spec.id)
  const matched: PluginPlatformId[] = []
  for (const rawId of selectedAgents) {
    if (VALID_PLUGIN_IDS.has(rawId)) {
      matched.push(rawId as PluginPlatformId)
      continue
    }
    try {
      matched.push(normalizePluginPlatform(rawId))
    } catch {
      // Ignore non-plugin agent IDs
    }
  }
  return [...new Set(matched.length > 0 ? matched : detectedPluginIds)]
}
