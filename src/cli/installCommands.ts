import { defineCommand } from 'citty'
import { PROJECT_DIR, isTruthyFlag } from './engineBootstrap.js'
import { isCliCancelledError, renderCliError, renderProgressLine } from './CliUx.js'
import {
  cancellationMessage,
  createCliStyler,
  isInteractiveTty,
  renderBrandBanner,
  renderBrandFooter,
  renderStepHeading,
  SCALE_BRAND,
} from './CliBrand.js'
import { normalizeLanguage, resolveCliLanguage } from '../i18n/Language.js'
import {
  runCustomerInstall,
  type CustomerInstallReport,
  type DependencyPackChoice,
} from '../setup/CustomerInstall.js'
import { runInteractiveGlobalInstallFlow } from '../setup/GlobalInstallFlow.js'
import { syncGlobalStandards } from '../standards/GlobalStandardsManager.js'
import { installFromOfflineArchive } from '../standards/GlobalLifecycleManager.js'
import { ensureEvolutionDirs } from '../standards/StandardsEvolution.js'

export const installCommand = defineCommand({
  meta: {
    name: 'install',
    description: 'Customer-first one-command SCALE workflow installation',
  },
  args: {
    dir: { type: 'string', default: '', description: 'Project directory (triggers project-level .scale install when explicitly provided)' },
    project: { type: 'boolean', default: false, description: 'Install project-level .scale workflow into the current repository' },
    agent: { type: 'string', default: '', description: 'Agent adapter, for example codex, claude-code, cursor, qoder' },
    profile: { type: 'string', default: '', description: 'Governance profile: minimal, standard, advanced, china-local' },
    'governance-pack': { type: 'string', default: '', description: 'Governance template pack, for example frontend-app or node-library' },
    pack: { type: 'string', default: '', description: 'Capability pack: core, recommended, full, ui, memory-knowledge, or comma-separated pack ids' },
    include: { type: 'string', default: '', description: 'Additional dependency ids to include explicitly' },
    apply: { type: 'boolean', default: false, description: 'Install ready third-party capabilities after planning' },
    yes: { type: 'boolean', default: false, description: 'Confirm third-party installation without prompting' },
    interactive: { type: 'boolean', default: true, description: 'Use standardized prompts when values are omitted' },
    'no-deps': { type: 'boolean', default: false, description: 'Install core workflow only, without dependency planning' },
    'skip-verify': { type: 'boolean', default: false, description: 'Skip setup verification' },
    git: { type: 'boolean', default: true, description: 'Prepare Git before install; --no-git skips all Git operations' },
    'git-init-nested': { type: 'boolean', default: false, description: 'Create an independent nested repository without changing the parent' },
    shield: { type: 'boolean', default: true, description: 'Compile Shield policy and register hooks; --no-shield skips it' },
    lang: { type: 'string', description: 'Output language zh/en' },
    'memory-provider': { type: 'string', description: 'Memory provider to configure during install. Supported defaults: hrain, gbrain' },
    'memory-mode': { type: 'string', description: 'Memory routing mode: auto, local-only, external-first' },
    'memory-endpoint': { type: 'string', description: 'Optional memory provider endpoint' },
    'memory-write-mode': { type: 'string', description: 'Memory write mode: disabled, candidate-only, enabled' },
    'allow-external-write': { type: 'boolean', default: false, description: 'Allow external memory writes' },
    global: { type: 'boolean', default: false, description: 'Install/sync global engineering standards across all detected or specified agents (default when no project flags are given)' },
    all: { type: 'boolean', default: false, description: 'With --global, write rules for all 23+ supported agents regardless of local detection' },
    agents: { type: 'string', default: '', description: 'Comma-separated agent ids for --global sync' },
    from: { type: 'string', default: '', description: 'With --global, install plugins offline from a GitHub Release ZIP archive' },
    sha256: { type: 'string', default: '', description: 'Expected SHA-256 checksum for offline archive verification' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview global sync targets without writing files' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable install report' },
  },
  async run({ args }) {
    const explicitLang = optionalString(args.lang)
    const explicitDir = optionalString(args.dir)
    const projectDir = explicitDir ?? PROJECT_DIR
    const lang = resolveCliLanguage({ lang: explicitLang, projectDir })
    // R7 非交互契约：非 TTY、--yes、--json 一律不输出横幅/进度，stdout 保持可直接 JSON.parse。
    const machineOutput = isTruthyFlag(args.json) || isTruthyFlag(args.yes) || !isInteractiveTty()
    const explicitProjectMode = isTruthyFlag(args.project)
      || Boolean(explicitDir)
      || Boolean(optionalString(args.agent))
      || Boolean(optionalString(args.profile))
      || Boolean(optionalString(args['governance-pack']))
      || Boolean(optionalString(args.pack))
      || Boolean(optionalString(args.include))
      || isTruthyFlag(args['no-deps'])
      || isTruthyFlag(args['git-init-nested'])
      || Boolean(optionalString(args['memory-provider']))
    // 纯全局默认：未显式传 --project / --dir 或项目级参数时，默认走用户级全局安装。
    const useGlobalMode = isTruthyFlag(args.global) || !explicitProjectMode
    if (useGlobalMode) {
      const agents = parseCommaList(args.agents)
      const dryRun = isTruthyFlag(args['dry-run'])
      const fromArchive = optionalString(args.from)
      if (fromArchive) {
        const offlineRes = installFromOfflineArchive({
          archivePath: fromArchive,
          expectedSha256: optionalString(args.sha256),
          agents: agents.length > 0 ? agents : undefined,
          all: isTruthyFlag(args.all),
          dryRun,
        })
        if (machineOutput) {
          console.log(JSON.stringify(offlineRes, null, 2))
        } else {
          const styler = createCliStyler(process.stdout)
          for (const line of renderBrandBanner({
            lang,
            styler,
            subtitle: lang === 'zh' ? '离线插件归档安装器' : 'Offline plugin archive installer',
            scopeNote: lang === 'zh' ? '安装作用域：全局用户级（离线 ZIP 校验安装）' : 'Scope: User-global (verified offline ZIP)',
          })) console.log(line)
          console.log(`  SCALE Offline Install (${offlineRes.archiveKind}, sha256=${offlineRes.sha256.slice(0, 12)}...)`)
          console.log(`  Agents: ${offlineRes.targetAgents.join(', ') || 'none'} | Files: ${offlineRes.installedFiles} | Verified: ${offlineRes.checksumVerified}`)
          for (const line of renderBrandFooter(lang, styler)) console.log(line)
        }
        return
      }
      if (!machineOutput && isTruthyFlag(args.interactive)) {
        const res = await runInteractiveGlobalInstallFlow({
          lang,
          explicitLang: Boolean(explicitLang),
          agents: agents.length > 0 ? agents : undefined,
          all: isTruthyFlag(args.all),
          dryRun,
        })
        if (res.interrupted) process.exitCode = 130
        else if (!res.ok) process.exitCode = 1
        return
      }
      if (!dryRun) ensureEvolutionDirs()
      const syncReport = syncGlobalStandards({
        all: isTruthyFlag(args.all),
        agents: agents.length > 0 ? agents : undefined,
        dryRun,
      })
      if (machineOutput) {
        console.log(JSON.stringify({ scope: 'global', ...syncReport }, null, 2))
      } else {
        console.log(`SCALE Global Standards Sync (${syncReport.syncedCount}/${syncReport.totalSelected} agents)`)
        for (const item of syncReport.targets) {
          console.log(`  [${item.status}] ${item.id} (${item.displayName}) -> ${item.rulePath}`)
        }
        console.log(`  Shared skills -> ${syncReport.sharedSkillsDir}`)
      }
      return
    }
    const output = process.stdout
    const styler = createCliStyler(output)
    const interactive = isTruthyFlag(args.interactive) && !machineOutput && isInteractiveTty()
    try {
      const pack = parseInstallPack(args.pack)
      if (!machineOutput) {
        for (const line of renderBrandBanner({
          lang,
          styler,
          subtitle: lang === 'zh' ? 'AI 工作流 + Agent OS 项目级安装器' : 'AI workflow + Agent OS project installer',
          scopeNote: lang === 'zh' ? `安装作用域：项目级 (${projectDir})` : `Scope: Project-local (${projectDir})`,
        })) console.log(line)
      }
      const report = await runCustomerInstall({
        projectDir,
        agent: optionalString(args.agent),
        profile: optionalString(args.profile),
        governancePack: optionalString(args['governance-pack']),
        dependencyPack: pack.dependencyPack,
        packIds: pack.packIds,
        includeIds: parseCommaList(args.include),
        apply: isTruthyFlag(args.apply),
        yes: isTruthyFlag(args.yes),
        interactive,
        skipDeps: isTruthyFlag(args['no-deps']),
        skipVerify: isTruthyFlag(args['skip-verify']),
        noGit: !isTruthyFlag(args.git),
        gitInitNested: isTruthyFlag(args['git-init-nested']),
        noShield: !isTruthyFlag(args.shield),
        lang: explicitLang ? normalizeLanguage(lang) : undefined,
        memoryProvider: optionalString(args['memory-provider']),
        memoryMode: normalizeMemoryModeArg(args['memory-mode']),
        memoryEndpoint: optionalString(args['memory-endpoint']),
        memoryWriteMode: normalizeMemoryWriteModeArg(args['memory-write-mode']),
        allowExternalWrite: isTruthyFlag(args['allow-external-write']) ? true : undefined,
        onProgress: machineOutput ? undefined : event => console.log(renderProgressLine(event)),
      })
      if (machineOutput) {
        console.log(JSON.stringify(report, null, 2))
      } else {
        renderInstallReport(report)
      }
      if (!report.ok) process.exitCode = 1
    } catch (error) {
      if (isCliCancelledError(error)) {
        if (!machineOutput) console.error(cancellationMessage(lang))
        else console.log(JSON.stringify({ ok: false, cancelled: true, error: 'cancelled' }))
        process.exitCode = 130
        return
      }
      if (machineOutput) {
        console.log(JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }, null, 2))
      } else {
        console.error(renderCliError(error, lang, {
          title: lang === 'zh' ? 'SCALE 安装失败' : 'SCALE install failed',
          command: 'scale install',
        }))
      }
      process.exitCode = 1
    }
  },
})

export function renderInstallReport(report: CustomerInstallReport, write: (line: string) => void = console.log): void {
  const lang = report.lang
  const styler = createCliStyler(process.stdout)
  const okSteps = report.steps.filter(step => step.status === 'ok')
  const skippedSteps = report.steps.filter(step => step.status === 'skip')
  const failedSteps = report.steps.filter(step => step.status === 'warn' || step.status === 'fail')
  write(`${renderStepHeading(4, 4, lang === 'zh' ? '安装结果总结' : 'Install summary', styler)}`)
  if (lang === 'zh') {
    write(`  项目: ${report.projectDir}`)
    write(`  语言: ${report.selection.language}`)
    write(`  Agent: ${report.selection.agent}`)
    write(`  Agent 明细: ${report.selection.agents.join(', ')}`)
    write(`  Profile: ${report.selection.profile}`)
    write(`  模板: ${report.selection.governancePack}`)
    write(`  第三方能力: ${report.selection.dependencyPackLabel}`)
    write(`  能力阶梯: ${report.capabilityTier.label}`)
    write(`    ${report.capabilityTier.summary}`)
    write(`    升级: ${report.capabilityTier.upgradeCommand}`)
    write(`  结果: ${report.ok ? '完成' : '需要处理'}`)
    write(`  配置: ${report.init.configPath}`)
    write(`  规则: ${report.init.knowledgeDocPath}`)
    write(`  语言规范: ${report.init.languagePolicyPath}`)
    write(`  数据目录: ${report.init.scaleDir}`)
    write(`  Git: ${report.git ? `${report.git.message}${report.git.commit ? ` (${report.git.commit})` : ''}` : '已跳过 (--no-git)'}`)
    write(`  Shield: ${report.shield ? report.shield.message : '已跳过 (--no-shield)'}`)
    write(`\n成功项 (${okSteps.length}):`)
    for (const step of okSteps) write(`  ✓ [${step.index}/${step.total}] ${step.label}${step.detail ? ` · ${step.detail}` : ''}`)
    write(`\n跳过项 (${skippedSteps.length}):`)
    if (skippedSteps.length === 0) write('  - 无')
    for (const step of skippedSteps) write(`  - [${step.index}/${step.total}] ${step.label}${step.detail ? ` · ${step.detail}` : ''}`)
    if (failedSteps.length > 0) {
      write(`\n需关注步骤 (${failedSteps.length}):`)
      for (const step of failedSteps) write(`  ! [${step.index}/${step.total}] ${step.label}${step.detail ? ` · ${step.detail}` : ''}`)
    }
    if (report.warnings.length > 0) {
      write(`\n警告 (${Math.min(report.warnings.length, 8)}/${report.warnings.length}):`)
      for (const warning of report.warnings.slice(0, 8)) write(`  - ${warning}`)
    }
    write('\n下一步命令:')
    for (const step of report.nextSteps) {
      write(`  ${step}`)
      write(`    ${explainNextStep(step, lang)}`)
    }
    write(`\n项目官网: ${SCALE_BRAND.siteUrl} · 更新日志: ${SCALE_BRAND.changelogUrl}`)
    for (const line of renderBrandFooter(lang, styler)) write(line)
    return
  }

  write(`  Project: ${report.projectDir}`)
  write(`  Language: ${report.selection.language}`)
  write(`  Agent: ${report.selection.agent}`)
  write(`  Agents: ${report.selection.agents.join(', ')}`)
  write(`  Profile: ${report.selection.profile}`)
  write(`  Template: ${report.selection.governancePack}`)
  write(`  Capabilities: ${report.selection.dependencyPackLabel}`)
  write(`  Capability tier: ${report.capabilityTier.label}`)
  write(`    ${report.capabilityTier.summary}`)
  write(`    Upgrade: ${report.capabilityTier.upgradeCommand}`)
  write(`  Result: ${report.ok ? 'complete' : 'needs attention'}`)
  write(`  Config: ${report.init.configPath}`)
  write(`  Rules: ${report.init.knowledgeDocPath}`)
  write(`  Language policy: ${report.init.languagePolicyPath}`)
  write(`  Data dir: ${report.init.scaleDir}`)
  write(`  Git: ${report.git ? `${report.git.message}${report.git.commit ? ` (${report.git.commit})` : ''}` : 'skipped (--no-git)'}`)
  write(`  Shield: ${report.shield ? report.shield.message : 'skipped (--no-shield)'}`)
  write(`\nSucceeded (${okSteps.length}):`)
  for (const step of okSteps) write(`  ✓ [${step.index}/${step.total}] ${step.label}${step.detail ? ` · ${step.detail}` : ''}`)
  write(`\nSkipped (${skippedSteps.length}):`)
  if (skippedSteps.length === 0) write('  - none')
  for (const step of skippedSteps) write(`  - [${step.index}/${step.total}] ${step.label}${step.detail ? ` · ${step.detail}` : ''}`)
  if (failedSteps.length > 0) {
    write(`\nNeeds attention (${failedSteps.length}):`)
    for (const step of failedSteps) write(`  ! [${step.index}/${step.total}] ${step.label}${step.detail ? ` · ${step.detail}` : ''}`)
  }
  if (report.warnings.length > 0) {
    write(`\nWarnings (${Math.min(report.warnings.length, 8)}/${report.warnings.length}):`)
    for (const warning of report.warnings.slice(0, 8)) write(`  - ${warning}`)
  }
  write('\nNext commands:')
  for (const step of report.nextSteps) {
    write(`  ${step}`)
    write(`    ${explainNextStep(step, lang)}`)
  }
  write(`\nProject site: ${SCALE_BRAND.siteUrl} · Changelog: ${SCALE_BRAND.changelogUrl}`)
  for (const line of renderBrandFooter(lang, styler)) write(line)
}

function explainNextStep(step: string, lang: 'zh' | 'en'): string {
  if (step.startsWith('scale setup ')) {
    return lang === 'zh'
      ? '安装可选第三方能力；核心工作流已经可用，这一步只补齐增强能力。'
      : 'Installs optional third-party capabilities; the core workflow already works.'
  }
  if (step.startsWith('scale doctor')) {
    return lang === 'zh'
      ? '检查当前项目的 SCALE 配置、运行时和治理健康度。'
      : 'Checks SCALE config, runtime, and governance health for this project.'
  }
  if (step.startsWith('scale status')) {
    return lang === 'zh'
      ? '查看当前任务、证据、门禁和工作流状态。'
      : 'Shows task, evidence, gate, and workflow status.'
  }
  if (step.startsWith('scale define')) {
    return lang === 'zh'
      ? '开始一个需求，把自然语言功能描述转成可执行规格。把 <feature> 换成你的需求。'
      : 'Starts a requirement and turns a feature description into an executable spec. Replace <feature>.'
  }
  return lang === 'zh' ? '按需执行。' : 'Run when needed.'
}

function parseInstallPack(value: unknown): { dependencyPack?: DependencyPackChoice; packIds?: string[] } {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return {}
  if (['core', 'none', 'no-deps', 'workflow'].includes(raw)) return { dependencyPack: 'core' }
  if (['recommended', 'recommend', 'default'].includes(raw)) return { dependencyPack: 'recommended' }
  if (['full', 'all'].includes(raw)) return { dependencyPack: 'full' }
  if (raw === 'ui') return { dependencyPack: 'ui' }
  if (['memory-knowledge', 'knowledge-memory', 'ai-os'].includes(raw)) return { dependencyPack: 'memory-knowledge' }
  return { packIds: parseCommaList(raw) }
}

function parseCommaList(value: unknown): string[] {
  const raw = String(value ?? '').trim()
  if (!raw) return []
  return raw.split(',').map(item => item.trim()).filter(Boolean)
}

function optionalString(value: unknown): string | undefined {
  const raw = String(value ?? '').trim()
  return raw ? raw : undefined
}

function normalizeMemoryModeArg(value: unknown): 'auto' | 'local-only' | 'external-first' | undefined {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'auto' || normalized === 'local-only' || normalized === 'external-first') return normalized
  return undefined
}

function normalizeMemoryWriteModeArg(value: unknown): 'disabled' | 'candidate-only' | 'enabled' | undefined {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'disabled' || normalized === 'candidate-only' || normalized === 'enabled') return normalized
  return undefined
}
