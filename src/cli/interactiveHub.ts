/**
 * SCALE Engine 无参数交互中心（TTY）：
 * 品牌横幅 + 安装 / 更新 / 状态 / 卸载入口，所有子流程复用同一 readline 会话。
 * 非 TTY 场景不会进入这里（由 cli.ts 输出 JSON），保证 CI 可直接 JSON.parse。
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  askCliConfirm,
  askCliSelect,
  createCliPromptSession,
  isCliCancelledError,
} from './CliUx.js'
import {
  cancellationMessage,
  cliVersion,
  createCliStyler,
  renderBrandBanner,
  renderBrandFooter,
  renderStepHeading,
  SCALE_BRAND,
} from './CliBrand.js'
import { runCustomerInstall } from '../setup/CustomerInstall.js'
import { renderInstallReport } from './installCommands.js'
import { runInteractiveUpdateFlow, type InteractiveUpdateOptions } from './updateCommands.js'
import { runInteractiveUninstallFlow } from './uninstallCommands.js'
import { detectScaleInstallMode } from '../standards/GlobalLifecycleManager.js'
import { resolveScalePackageRoot } from '../standards/GlobalStandardsManager.js'
import { inspectAllPlatformPlugins, installDetectedOrAllPlugins } from '../plugins/PluginLifecycleManager.js'
import { createOpenCommandReport, renderOpenReport } from './openCommands.js'

export interface InteractiveHubOptions {
  lang?: 'zh' | 'en'
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  projectDir?: string
  homeDir?: string
  fetchImpl?: InteractiveUpdateOptions['fetchImpl']
  execImpl?: InteractiveUpdateOptions['execImpl']
}

export interface InteractiveHubResult {
  interrupted?: boolean
  action?: 'install' | 'plugins' | 'open' | 'update' | 'uninstall' | 'status' | 'exit'
}

export async function runInteractiveHub(options: InteractiveHubOptions = {}): Promise<InteractiveHubResult> {
  const output = options.output ?? process.stdout
  const input = options.input ?? process.stdin
  const lang = options.lang ?? 'zh'
  const zh = lang === 'zh'
  const styler = createCliStyler(output)
  const write = (line = '') => output.write(`${line}\n`)
  const session = createCliPromptSession(input, output)
  const projectDir = resolve(options.projectDir ?? process.cwd())
  let lastAction: InteractiveHubResult['action']

  try {
    for (const line of renderBrandBanner({ lang, styler })) write(line)
    const installMode = detectScaleInstallMode(resolveScalePackageRoot())
    write(`  ${styler.dim(zh ? '版本' : 'Version')}  v${cliVersion()}  ${styler.dim('·')}  ${installMode}`)
    write(`  ${styler.dim(zh ? '项目' : 'Project')}  ${projectDir}  ${styler.dim('·')}  ${existsSync(join(projectDir, '.scale')) ? (zh ? '已接入 SCALE' : 'SCALE installed') : (zh ? '尚未接入' : 'not installed yet')}`)
    write('')

    for (;;) {
      const choice = await askCliSelect(session, {
        title: zh ? '请选择要执行的操作' : 'What would you like to do?',
        lang,
        defaultValue: 'exit',
        choices: [
          { value: 'install', label: zh ? '安装 / 接入当前项目（交互式向导）' : 'Install / connect this project (interactive)', hint: zh ? '检测项目、选择宿主与治理强度、给出计划摘要后执行' : 'Detect project, choose hosts and profile, review plan summary, then apply' },
          { value: 'plugins', label: zh ? '安装 / 同步原生宿主插件（10 大平台）' : 'Install / sync native host plugins (10 platforms)', hint: zh ? '自动探测本机已装宿主并同步离线便携插件包' : 'Detect local hosts and sync portable plugin bundles' },
          { value: 'open', label: zh ? '打开可视化工作台（Unified Studio）' : 'Open Unified AI OS Studio', hint: zh ? '启动本地常驻服务并打开浏览器面板' : 'Start local daemon and open browser Studio' },
          { value: 'update', label: zh ? '检查并安装更新' : 'Check for updates and apply', hint: zh ? '显示当前版本 → 最新版本与将同步的内容' : 'Shows installed → latest version and what will be synced' },
          { value: 'status', label: zh ? '查看版本与项目状态' : 'Show version and project status', hint: zh ? '版本、安装形态、项目接入状态与文档入口' : 'Version, install mode, project state and docs links' },
          { value: 'uninstall', label: zh ? '卸载（默认保留个人记忆数据）' : 'Uninstall (keeps personal memory data by default)', hint: zh ? '先预览清单，再确认；清除记忆需二次确认' : 'Preview first, then confirm; purging memory needs double confirmation' },
          { value: 'exit', label: zh ? '退出' : 'Exit', hint: zh ? '不执行任何操作' : 'Do nothing and leave' },
        ],
      })
      lastAction = choice
      write('')

      if (choice === 'exit') break
      if (choice === 'status') {
        write(renderStepHeading(1, 1, zh ? '当前状态' : 'Current status', styler))
        write(`  ${zh ? '版本' : 'Version'}     v${cliVersion()} (${installMode})`)
        write(`  ${zh ? '项目目录' : 'Project'}    ${projectDir}`)
        write(`  ${zh ? '接入状态' : 'Installed'}  ${existsSync(join(projectDir, '.scale', 'config.yaml')) ? (zh ? '是（.scale/config.yaml 存在）' : 'yes (.scale/config.yaml present)') : (zh ? '否（运行安装向导接入）' : 'no (run the install wizard)')}`)
        write(`  ${zh ? '官网' : 'Site'}       ${SCALE_BRAND.siteUrl}`)
        write(`  ${zh ? '路线图' : 'Roadmap'}    ${SCALE_BRAND.roadmapUrl}`)
        write(`  ${zh ? '更新日志' : 'Changelog'}  ${SCALE_BRAND.changelogUrl}`)
        write('')
        continue
      }
      if (choice === 'install') {
        const report = await runCustomerInstall({
          projectDir,
          interactive: true,
          lang,
          output,
          promptSession: session,
        })
        write('')
        renderInstallReport(report, write)
        write('')
        continue
      }
      if (choice === 'plugins') {
        const overview = inspectAllPlatformPlugins()
        const detected = overview.platforms.filter(p => p.detected)
        write(renderStepHeading(1, 2, zh ? '探测本机已安装宿主平台' : 'Detect locally installed host platforms', styler))
        write(`  ${zh ? '检测到' : 'Detected'}: ${detected.length > 0 ? detected.map(p => p.id).join(', ') : (zh ? '无（可在后续用 scale plugin install --all）' : 'none (use scale plugin install --all)')}`)
        if (detected.length > 0) {
          const confirm = await askCliConfirm(session, {
            title: zh ? `是否以离线便携模式同步这 ${detected.length} 个宿主插件？` : `Sync portable plugin bundles for these ${detected.length} detected hosts?`,
            defaultValue: true,
            lang,
          })
          if (confirm) {
            write(renderStepHeading(2, 2, zh ? '同步原生插件包' : 'Syncing native plugin bundles', styler))
            const batch = installDetectedOrAllPlugins({ mode: 'portable', connectHost: true, apply: true })
            for (const item of batch.results) write(`  - ${item.message}`)
          }
        }
        write('')
        continue
      }
      if (choice === 'open') {
        const report = createOpenCommandReport({ projectDir, openBrowser: true })
        renderOpenReport(report)
        write('')
        continue
      }
      if (choice === 'update') {
        const res = await runInteractiveUpdateFlow({
          lang,
          output,
          input,
          homeDir: options.homeDir,
          fetchImpl: options.fetchImpl,
          execImpl: options.execImpl,
          session,
        })
        if (res.interrupted) return { interrupted: true, action: 'update' }
        write('')
        continue
      }
      if (choice === 'uninstall') {
        const res = await runInteractiveUninstallFlow({
          lang,
          output,
          input,
          projectDir,
          session,
        })
        if (res.interrupted) return { interrupted: true, action: 'uninstall' }
        write('')
        continue
      }
    }

    for (const line of renderBrandFooter(lang, styler)) write(line)
    return { action: lastAction }
  } catch (error) {
    if (isCliCancelledError(error)) {
      write(cancellationMessage(lang))
      return { interrupted: true, action: lastAction }
    }
    throw error
  } finally {
    session.rl.close()
  }
}
