#!/usr/bin/env node
// SCALE Engine — Lazy CLI Entrypoint
// Subcommands are loaded on demand via citty Resolvable loaders to keep cold start fast.

import { defineCommand, runMain, type ArgsDef, type CommandDef } from 'citty'
import { SCALE_ENGINE_VERSION, getScaleEngineReleaseManifest } from '../version.js'

function lazy<M extends Record<string, unknown>, K extends keyof M>(
  loader: () => Promise<M>,
  exportName: K,
): () => Promise<CommandDef<ArgsDef>> {
  return async () => {
    const mod = await loader()
    return mod[exportName] as CommandDef<ArgsDef>
  }
}

const main = defineCommand({
  meta: {
    name: 'scale',
    version: SCALE_ENGINE_VERSION,
    description: `SCALE Engine v${SCALE_ENGINE_VERSION} — Build · Govern · Replay · Evolve | Agent Governance Runtime and AI Engineering OS`,
  },
  subCommands: {
    version: defineCommand({
      meta: { name: 'version', description: 'Print package version and build provenance' },
      args: {
        json: { type: 'boolean', default: false, description: 'Print the release manifest as JSON' },
      },
      run({ args }) {
        const manifest = getScaleEngineReleaseManifest()
        if (args.json) {
          console.log(JSON.stringify(manifest, null, 2))
          return
        }
        console.log(`${manifest.package.name}@${manifest.package.version}`)
        console.log(`Commit: ${manifest.source.commit ?? 'unknown (source checkout)'}`)
        console.log(`Built: ${manifest.build.timestamp ?? 'unknown'}`)
      },
    }),

    // Lite Mode (agent-skills style interactive entry)
    lite: lazy(() => import('../cli/liteCommands.js'), 'liteCommand'),

    // Vibe Templates (one-click prompt workflow)
    vibe: lazy(() => import('../cli/vibeCommands.js'), 'vibeCommand'),
    'vibe-next': lazy(() => import('../cli/vibeCommands.js'), 'vibeNextCommand'),
    'vibe-index': lazy(() => import('../cli/vibeCommands.js'), 'vibeIndexCommand'),

    // Phase-Aligned Commands (agent-skills style)
    define: lazy(() => import('../cli/phaseCommands.js'), 'phaseDefine'),
    plan: lazy(() => import('../cli/phaseCommands.js'), 'phasePlan'),
    build: lazy(() => import('../cli/phaseCommands.js'), 'phaseBuild'),
    verify: lazy(() => import('../cli/phaseCommands.js'), 'phaseVerify'),
    review: lazy(() => import('../cli/phaseCommands.js'), 'phaseReview'),
    ship: lazy(() => import('../cli/phaseCommands.js'), 'phaseShip'),
    run: lazy(() => import('../cli/runCommand.js'), 'runCommand'),

    // Original & core commands (lazy-loaded)
    init: lazy(() => import('../cli/initConfigCommands.js'), 'initCommand'),
    install: lazy(() => import('../cli/installCommands.js'), 'installCommand'),
    setup: lazy(() => import('../cli/initConfigCommands.js'), 'setupCommand'),
    bootstrap: lazy(() => import('../cli/initConfigCommands.js'), 'bootstrapCommand'),
    doctor: lazy(() => import('../cli/evolveDoctorCommands.js'), 'doctorCommand'),
    session: lazy(() => import('../cli/sessionCommands.js'), 'sessionCommand'),
    gate: lazy(() => import('../cli/gateInlineCommands.js'), 'gateCommand'),
    gates: lazy(() => import('../cli/gateStatusCommands.js'), 'gatesCommand'),
    'meta-governance': lazy(() => import('../cli/metaGovernanceCommands.js'), 'metaGovernanceCommand'),
    create: lazy(() => import('../cli/artifactCrudCommands.js'), 'createCommand'),
    list: lazy(() => import('../cli/artifactCrudCommands.js'), 'listCommand'),
    show: lazy(() => import('../cli/artifactCrudCommands.js'), 'showCommand'),
    suggest: lazy(() => import('../cli/artifactCrudCommands.js'), 'suggestCommand'),
    transition: lazy(() => import('../cli/transitionCommands.js'), 'transitionCommand'),
    verifyTask: lazy(() => import('../cli/transitionCommands.js'), 'verifyTaskCommand'),
    role: lazy(() => import('../cli/transitionCommands.js'), 'roleCommand'),
    context: lazy(() => import('../cli/contextCommands.js'), 'contextCommand'),
    evolve: lazy(() => import('../cli/evolveDoctorCommands.js'), 'evolveCommand'),
    stats: lazy(() => import('../cli/dependencyTddCommands.js'), 'statsCommand'),
    preflight: lazy(() => import('../cli/coreInlineCommands.js'), 'preflight'),
    upgrade: lazy(() => import('../cli/upgradeAssetsCommands.js'), 'upgradeCommand'),
    update: lazy(() => import('../cli/updateCommands.js'), 'updateCommand'),
    governance: lazy(() => import('../cli/coreInlineCommands.js'), 'governance'),
    prompt: lazy(() => import('../cli/promptCommands.js'), 'promptCommand'),
    rules: lazy(() => import('../cli/rulesCommands.js'), 'rulesCommand'),
    score: lazy(() => import('../cli/scoreCommands.js'), 'scoreCommand'),
    'ai-os': lazy(() => import('../cli/coreInlineCommands.js'), 'aiOs'),
    codegraph: lazy(() => import('../cli/codegraphCommands.js'), 'codegraphCommand'),
    eval: lazy(() => import('../cli/evalCommands.js'), 'evalCommand'),
    'shadow-replay': lazy(() => import('../cli/shadowReplayCommands.js'), 'shadowReplayCommand'),
    artifact: lazy(() => import('../cli/upgradeAssetsCommands.js'), 'artifactCommand'),
    assets: lazy(() => import('../cli/upgradeAssetsCommands.js'), 'assetsCommand'),
    standards: lazy(() => import('../cli/upgradeAssetsCommands.js'), 'standardsCommand'),
    'sync-global': lazy(() => import('../cli/upgradeAssetsCommands.js'), 'syncGlobalCommand'),
    metrics: lazy(() => import('../cli/dependencyTddCommands.js'), 'metricsCommand'),
    'task-artifacts': lazy(() => import('../cli/coreInlineCommands.js'), 'taskArtifacts'),
    workspace: lazy(() => import('../cli/coreInlineCommands.js'), 'workspace'),
    status: lazy(() => import('../cli/coreInlineCommands.js'), 'status'),
    workflow: lazy(() => import('../cli/workflowEvidenceCommands.js'), 'workflowCommand'),
    loop: lazy(() => import('../cli/loopCommands.js'), 'loopCommand'),
    evidence: lazy(() => import('../cli/workflowEvidenceCommands.js'), 'evidenceCommand'),
    runtime: lazy(() => import('../cli/runtimeSkillCommands.js'), 'runtimeCommand'),
    task: lazy(() => import('../cli/agentOsCommands.js'), 'taskCommand'),
    bridge: lazy(() => import('../cli/agentOsCommands.js'), 'bridgeCommand'),
    capability: lazy(() => import('../cli/agentOsCommands.js'), 'capabilityCommand'),
    shell: lazy(() => import('../cli/agentOsCommands.js'), 'shellCommand'),
    delegation: lazy(() => import('../cli/agentOsCommands.js'), 'delegationCommand'),
    'cortex-promotion': lazy(() => import('../cli/agentOsCommands.js'), 'cortexPromotionCommand'),
    token: lazy(() => import('../cli/runtimeSkillCommands.js'), 'token'),
    memory: lazy(() => import('../cli/runtimeSkillCommands.js'), 'memoryCommand'),
    diagnose: lazy(() => import('../cli/diagnoseHuntCommands.js'), 'diagnoseCommand'),
    hunt: lazy(() => import('../cli/diagnoseHuntCommands.js'), 'huntCommand'),
    dependency: lazy(() => import('../cli/dependencyTddCommands.js'), 'dependencyCommand'),
    tdd: lazy(() => import('../cli/dependencyTddCommands.js'), 'tddCommand'),
    tool: lazy(() => import('../cli/toolAgentCommands.js'), 'toolCommand'),
    tools: lazy(() => import('../cli/toolAgentCommands.js'), 'toolCommand'),
    skill: lazy(() => import('../cli/runtimeSkillCommands.js'), 'skillCommand'),
    skills: lazy(() => import('../cli/runtimeSkillCommands.js'), 'skillCommand'),
    agent: lazy(() => import('../cli/toolAgentCommands.js'), 'agentCommand'),
    'agent-control': lazy(() => import('../cli/agentControlCommands.js'), 'agentControlCommand'),
    dashboard: lazy(() => import('../cli/dashboardCommands.js'), 'dashboardCommand'),
    open: lazy(() => import('../cli/openCommands.js'), 'openCommand'),
    smoke: lazy(() => import('../cli/smokeCommands.js'), 'smokeCommand'),
    team: lazy(() => import('../cli/toolAgentCommands.js'), 'teamCommand'),
    product: lazy(() => import('../cli/productCommands.js'), 'productCommand'),
    products: lazy(() => import('../cli/productCommands.js'), 'productCommand'),
    'create-prd': lazy(() => import('../cli/artifactCrudCommands.js'), 'createPRDCommand'),
    'out-of-scope': lazy(() => import('../cli/runtimeSkillCommands.js'), 'outOfScopeCommand'),
    config: lazy(() => import('../cli/initConfigCommands.js'), 'configCommand'),
    quickstart: lazy(() => import('../cli/quickstartCommands.js'), 'quickstartCommand'),
    onboard: lazy(() => import('../cli/onboardCommands.js'), 'onboardCommand'),
    tui: lazy(() => import('../cli/tuiCommands.js'), 'tuiCommand'),
    qa: lazy(() => import('../cli/qaCommands.js'), 'qaCommand'),
    'auto-fix': lazy(() => import('../cli/autofixCommands.js'), 'autofixCommand'),
    'cost-report': lazy(() => import('../cli/costCommands.js'), 'costReportCommand'),
    'cost-optimize': lazy(() => import('../cli/costCommands.js'), 'costOptimizeCommand'),
    'cross-review': lazy(() => import('../review/reviewCommands.js'), 'reviewCommand'),
    'review-delta': lazy(() => import('../cli/deltaReviewCommands.js'), 'deltaReviewCommand'),
    shield: lazy(() => import('../cli/shieldCommands.js'), 'shieldCommand'),
    security: lazy(() => import('../cli/securityCommands.js'), 'securityCommand'),
    spec: lazy(() => import('../cli/specCommands.js'), 'specCommand'),
    clean: lazy(() => import('../cli/cleanCommands.js'), 'cleanCommand'),
    migrate: lazy(() => import('../cli/migrateCommands.js'), 'migrateCommand'),
    uninstall: lazy(() => import('../cli/uninstallCommands.js'), 'uninstallCommand'),
    git: lazy(() => import('../cli/gitCommands.js'), 'gitCommand'),
    github: lazy(() => import('../cli/githubCommands.js'), 'githubCommand'),
    'commit-suggest': lazy(() => import('../cli/commitSuggestCommands.js'), 'commitSuggestCommand'),
    orch: lazy(() => import('../cli/orchCommands.js'), 'orchCommand'),
    cortex: lazy(() => import('../cli/cortexCommands.js'), 'cortexCommand'),
    media: lazy(() => import('../cli/mediaCommands.js'), 'mediaCommand'),
    compact: lazy(() => import('../cli/compactCommands.js'), 'compactCommand'),
    env: lazy(() => import('../cli/envCommands.js'), 'envCommand'),
    plugin: lazy(() => import('../cli/pluginCommands.js'), 'pluginCommand'),
  },
})

async function bootstrap(): Promise<void> {
  const rawArgs = process.argv.slice(2)
  if (rawArgs.length === 0) {
    const { isInteractiveTty } = await import('../cli/CliBrand.js')
    if (isInteractiveTty()) {
      const { runInteractiveHub } = await import('../cli/interactiveHub.js')
      const result = await runInteractiveHub()
      if (result.interrupted) process.exitCode = 130
      return
    }
    // 非 TTY 无参数：保持纯 JSON 契约，不输出横幅或提问。
    console.log(JSON.stringify({
      name: '@hongmaple0820/scale-engine',
      version: SCALE_ENGINE_VERSION,
      usage: 'scale <command> [options]',
      commands: ['install', 'setup', 'update', 'uninstall', 'open', 'smoke', 'doctor'],
      site: 'https://scale-engine.hongmaple.top/',
      mirrorSite: 'https://hongmaple0820.github.io/scale-engine/',
    }, null, 2))
    return
  }
  normalizeUpgradeRootOptionValues(process.argv)
  runMain(main)
}

void bootstrap()

function normalizeUpgradeRootOptionValues(argv: string[]): void {
  const upgradeIndex = argv.findIndex((value, index) => index > 1 && value === 'upgrade')
  if (upgradeIndex < 0) return
  for (let index = upgradeIndex + 1; index < argv.length - 1; index += 1) {
    if (!['--dir', '--target-version', '--lang'].includes(argv[index])) continue
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) continue
    argv.splice(index, 2, `${argv[index]}=${value}`)
  }
}
