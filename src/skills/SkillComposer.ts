// SCALE Engine — Dynamic Composable Skill Workflow Engine
// Combines SkillPlanner policy rules + SkillRadar safety signals + SkillDynamicIndex
// (all user-installed skills across all platforms) + SkillOutcomeStore feedback
// into an executable staged DAG (DEFINE -> PLAN -> BUILD -> VERIFY -> REVIEW -> SHIP).

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type { IEventBus } from '../core/eventBus.js'
import { searchInstalledSkills } from './SkillDynamicIndex.js'
import type { SkillExecutor, SkillExecutionResult } from './SkillExecutor.js'
import { scanUnifiedSkills } from './SkillHubManager.js'
import { computeSkillOutcomeStats, recordSkillOutcome } from './SkillOutcomeStore.js'
import { evaluateSkillRadar } from './SkillRadar.js'
import type { SkillRegistry } from './SkillRegistry.js'
import { SKILL_REPOSITORY } from './SkillRepository.js'
import { createSkillPlan, loadSkillRoutingPolicy } from './routing/index.js'
import type {
  ComposedSkillEdge,
  ComposedSkillNode,
  ComposedSkillWorkflow,
  SkillPlaybookDraft,
  SkillWorkflowStage,
  UnifiedInstalledSkill,
} from '../shared/skillHubTypes.js'

const STAGE_ORDER: readonly SkillWorkflowStage[] = ['DEFINE', 'PLAN', 'BUILD', 'VERIFY', 'REVIEW', 'SHIP']

function stageIndex(stage: SkillWorkflowStage): number {
  return STAGE_ORDER.indexOf(stage)
}

export interface ComposeSkillWorkflowOptions {
  task: string
  taskId?: string
  level?: 'S' | 'M' | 'L' | 'CRITICAL'
  files?: string[]
  services?: string[]
  phase?: string
  maxSkills?: number
  projectDir?: string
  scaleDir?: string
  homeDir?: string
  includeMarketSuggestions?: boolean
  installedSkills?: UnifiedInstalledSkill[]
}

function classifyStage(skillId: string, domain: string | undefined, hintText: string): SkillWorkflowStage {
  const corpus = `${skillId} ${domain ?? ''} ${hintText}`.toLowerCase()
  if (/release|publish|deploy|ship|cloudflare|tag|changelog|发版|发布|部署|上线/.test(corpus)) return 'SHIP'
  if (/review|audit|security|hygiene|telemetry|impeccable|审查|审计|安全|门面/.test(corpus)) return 'REVIEW'
  if (/verify|test|e2e|playwright|qa|doctor|check|smoke|验证|测试|端到端/.test(corpus)) return 'VERIFY'
  if (/define|interview|spec|prd|grill|requirement|reframe|需求|澄清/.test(corpus)) return 'DEFINE'
  if (/plan|architect|design|taste|diagram|playbook|planning|context|规划|架构|设计/.test(corpus)) return 'PLAN'
  return 'BUILD'
}

function stageIo(stage: SkillWorkflowStage): { inputs: string[]; outputs: string[] } {
  switch (stage) {
    case 'DEFINE': return { inputs: ['task-brief'], outputs: ['scope-and-constraints'] }
    case 'PLAN': return { inputs: ['scope-and-constraints'], outputs: ['skill-plan.md', 'architecture-plan'] }
    case 'BUILD': return { inputs: ['architecture-plan'], outputs: ['code-and-assets'] }
    case 'VERIFY': return { inputs: ['code-and-assets'], outputs: ['verification-evidence'] }
    case 'REVIEW': return { inputs: ['verification-evidence'], outputs: ['review-signoff'] }
    case 'SHIP': return { inputs: ['review-signoff'], outputs: ['release-artifacts'] }
  }
}

function roleForStage(stage: SkillWorkflowStage, isPrimary: boolean): ComposedSkillNode['role'] {
  if (stage === 'VERIFY' || stage === 'REVIEW') return 'verifier'
  return isPrimary ? 'primary' : 'supporting'
}

function findRepoEntry(skillId: string) {
  const lower = skillId.toLowerCase()
  return SKILL_REPOSITORY.find(entry => entry.id.toLowerCase() === lower)
}

function assertAcyclic(nodes: ComposedSkillNode[], edges: ComposedSkillEdge[]): void {
  const adj = new Map<string, string[]>()
  for (const node of nodes) adj.set(node.skillId, [])
  for (const edge of edges) {
    const list = adj.get(edge.from)
    if (list) list.push(edge.to)
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string) => {
    if (visited.has(id)) return
    if (visiting.has(id)) {
      throw new Error(`Cycle detected in composed skill workflow at node "${id}"`)
    }
    visiting.add(id)
    for (const next of adj.get(id) ?? []) visit(next)
    visiting.delete(id)
    visited.add(id)
  }
  for (const node of nodes) visit(node.skillId)
}

export function topologicalOrderNodes(workflow: ComposedSkillWorkflow): ComposedSkillNode[] {
  const byId = new Map(workflow.nodes.map(n => [n.skillId, n]))
  const inDegree = new Map<string, number>()
  const adj = new Map<string, string[]>()
  for (const node of workflow.nodes) {
    inDegree.set(node.skillId, 0)
    adj.set(node.skillId, [])
  }
  for (const edge of workflow.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue
    adj.get(edge.from)!.push(edge.to)
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1)
  }

  const queue: string[] = workflow.nodes
    .filter(n => (inDegree.get(n.skillId) ?? 0) === 0)
    .sort((a, b) => stageIndex(a.stage) - stageIndex(b.stage) || b.score - a.score)
    .map(n => n.skillId)

  const ordered: ComposedSkillNode[] = []
  while (queue.length > 0) {
    const id = queue.shift()!
    const node = byId.get(id)
    if (node) ordered.push(node)
    for (const next of adj.get(id) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, deg)
      if (deg === 0) queue.push(next)
    }
  }
  return ordered.length === workflow.nodes.length ? ordered : [...workflow.nodes]
}

function renderWorkflowMarkdown(workflow: ComposedSkillWorkflow): string {
  const lines: string[] = [
    `# Composed Skill Workflow (${workflow.id})`,
    '',
    `- **Task**: ${workflow.task}`,
    `- **Level**: ${workflow.level}`,
    `- **Domains**: ${workflow.detectedDomains.map(d => `${d.domain}(${d.score})`).join(', ') || 'general'}`,
    `- **Candidates scanned**: ${workflow.totalCandidatesScanned}`,
    `- **Estimated metadata budget**: ~${workflow.contextBudgetTokens} tokens`,
    '',
    '## Pipeline Diagram',
    '',
    '```mermaid',
    'flowchart LR',
  ]

  for (const node of workflow.nodes) {
    const safeId = node.skillId.replace(/[^a-zA-Z0-9_]/g, '_')
    const status = node.installed ? 'OK' : 'MISSING'
    lines.push(`  ${safeId}["${node.stage}: ${node.skillId} (${status})"]`)
  }
  for (const edge of workflow.edges) {
    const fromId = edge.from.replace(/[^a-zA-Z0-9_]/g, '_')
    const toId = edge.to.replace(/[^a-zA-Z0-9_]/g, '_')
    lines.push(`  ${fromId} --> ${toId}`)
  }

  lines.push(
    '```',
    '',
    '## Staged Nodes',
    '',
    '| Stage | Skill | Source | Installed | Score | Depends On | Rationale |',
    '| --- | --- | --- | --- | ---: | --- | --- |',
  )

  for (const node of workflow.nodes) {
    lines.push(
      `| ${node.stage} | \`${node.skillId}\` | ${node.source} | ${node.installed ? 'yes' : 'no'} | ${node.score.toFixed(2)} | ${node.dependsOn.join(', ') || '-'} | ${node.rationale.replace(/\|/g, '\\|')} |`,
    )
  }

  if (workflow.missingRecommended.length > 0) {
    lines.push('', '## Missing Recommended Skills', '', ...workflow.missingRecommended.map(s => `- \`${s}\``))
  }

  lines.push('', '## Fallback Policy', '', workflow.fallbackPolicy)
  return lines.join('\n')
}

function renderPromptBundle(workflow: ComposedSkillWorkflow): string {
  const lines: string[] = [
    `请按以下动态编排的 Skills 工作流执行任务（等级 ${workflow.level}）：`,
    `任务目标：${workflow.task}`,
    '',
    '执行阶段与按需加载路径：',
  ]

  for (const stageGroup of workflow.stages) {
    lines.push(`\n### ${stageGroup.stage}`)
    for (const nodeId of stageGroup.nodeIds) {
      const node = workflow.nodes.find(n => n.skillId === nodeId)
      if (!node) continue
      const loc = node.skillMdPath ? ` -> 读取 \`${node.skillMdPath}\`` : ' -> 尚未安装，建议先从云市场安装或走 fallback'
      lines.push(`- **${node.skillId}** (${node.role}, score=${node.score.toFixed(2)})${loc}`)
      if (node.evidenceRequired.length > 0) {
        lines.push(`  证据要求：${node.evidenceRequired.join(' / ')}`)
      }
    }
  }

  lines.push(
    '',
    '约束：',
    '- 按阶段依赖顺序推进；先加载当前阶段所需的 `SKILL.md`，避免一次性读取全部技能全文。',
    '- 完成后记录真实命令验证输出，并给出未验证项说明。',
  )
  return lines.join('\n')
}

export function composeSkillWorkflow(options: ComposeSkillWorkflowOptions): ComposedSkillWorkflow {
  const task = options.task.trim()
  const level = options.level ?? 'M'
  const files = options.files ?? []
  const services = options.services ?? []
  const maxSkills = Math.max(2, Math.min(16, options.maxSkills ?? 8))
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleDirName = options.scaleDir ?? '.scale'
  const scaleAbs = resolve(projectDir, scaleDirName)

  const installedSkills = options.installedSkills ?? scanUnifiedSkills({
    projectDir,
    scaleDir: scaleDirName,
    homeDir: options.homeDir,
  }).skills

  const installedBySlug = new Map<string, UnifiedInstalledSkill>()
  for (const skill of installedSkills) {
    if (!skill.enabled) continue
    const key = skill.slug.toLowerCase()
    const existing = installedBySlug.get(key)
    if (!existing || (existing.scope !== 'project' && skill.scope === 'project')) {
      installedBySlug.set(key, skill)
    }
  }

  const policy = loadSkillRoutingPolicy(projectDir, scaleAbs)
  const plan = createSkillPlan({
    taskId: options.taskId ?? `COMP-${Date.now()}`,
    taskName: task,
    description: task,
    level,
    files,
    services,
    policy,
  })

  const radar = evaluateSkillRadar({
    projectDir,
    scaleDir: scaleDirName,
    task,
    phase: options.phase,
    level,
    files,
    services,
  })

  const dynamicSearch = searchInstalledSkills({
    task,
    files,
    services,
    phase: options.phase,
    projectDir,
    scaleDir: scaleDirName,
    homeDir: options.homeDir,
    topK: maxSkills * 2,
    installedSkills,
  })

  const outcomeStats = computeSkillOutcomeStats(scaleAbs)
  const nodesById = new Map<string, ComposedSkillNode>()

  const addNode = (node: ComposedSkillNode) => {
    const key = node.skillId.toLowerCase()
    const existing = nodesById.get(key)
    if (!existing || node.score > existing.score) {
      nodesById.set(key, existing ? {
        ...node,
        installed: node.installed || existing.installed,
        skillMdPath: node.skillMdPath ?? existing.skillMdPath,
        platformId: node.platformId ?? existing.platformId,
        source: existing.source === 'policy-required' ? existing.source : node.source,
      } : node)
    }
  }

  // 1) Mandatory policy required skills
  for (const reqId of plan.requiredSkills) {
    const local = installedBySlug.get(reqId.toLowerCase())
    const repo = findRepoEntry(reqId)
    const boost = outcomeStats.bySkillId.get(reqId)?.outcomeBoost ?? 0
    const stage = classifyStage(reqId, local?.domain ?? repo?.category, repo?.description ?? '')
    const io = stageIo(stage)
    addNode({
      skillId: reqId,
      name: local?.name ?? repo?.name ?? reqId,
      stage,
      role: 'primary',
      source: 'policy-required',
      installed: Boolean(local),
      platformId: local?.platformId,
      skillMdPath: local?.skillMdPath,
      score: Number((1.0 + boost).toFixed(4)),
      lexicalScore: 0.4,
      domainScore: 0.6,
      outcomeBoost: boost,
      dependsOn: [],
      inputs: io.inputs,
      outputs: io.outputs,
      evidenceRequired: repo?.orchestration.requiredEvidence ?? plan.requiredVerification.slice(0, 3),
      fallback: radar.recommendations.find(r => r.id === reqId)?.fallback ?? 'Record manual evidence and skip reason in skill-evidence.md.',
      rationale: '政策必选技能（SkillRoutingPolicy requiredSkills）',
    })
  }

  // 2) Dynamically discovered local installed skills (incl. user custom & maple-skills!)
  for (const match of dynamicSearch.matches) {
    const s = match.skill
    if (nodesById.has(s.slug.toLowerCase())) continue
    const stage = classifyStage(s.slug, s.domain, `${s.description} ${s.tags.join(' ')}`)
    const io = stageIo(stage)
    const isProject = s.scope === 'project'
    addNode({
      skillId: s.slug,
      name: s.name,
      stage,
      role: roleForStage(stage, match.score >= 0.45),
      source: isProject ? 'project-skill' : 'local-installed',
      installed: true,
      platformId: s.platformId,
      skillMdPath: s.skillMdPath,
      score: match.score,
      lexicalScore: match.lexicalScore,
      domainScore: match.domainScore,
      outcomeBoost: match.outcomeBoost,
      dependsOn: [],
      inputs: io.inputs,
      outputs: io.outputs,
      evidenceRequired: isProject ? ['skill-evidence.md'] : [],
      fallback: 'Continue with standard project conventions if skipped.',
      rationale: `动态检索命中 (${match.matchedTerms.join(', ') || s.scope})`,
    })
  }

  // 3) Policy recommended & SkillRadar combineWith expansion
  const includeMarket = options.includeMarketSuggestions !== false
  const missingRecommended: string[] = []
  const extraIds = new Set<string>([
    ...plan.recommendedSkills,
    ...radar.recommendations.slice(0, 4).map(r => r.id),
  ])
  for (const node of Array.from(nodesById.values())) {
    const repo = findRepoEntry(node.skillId)
    for (const partner of repo?.orchestration.combineWith ?? []) {
      extraIds.add(partner)
    }
  }

  for (const recId of extraIds) {
    const lower = recId.toLowerCase()
    if (nodesById.has(lower)) continue
    const local = installedBySlug.get(lower)
    const repo = findRepoEntry(recId)
    if (!local && !includeMarket) {
      missingRecommended.push(recId)
      continue
    }
    const boost = outcomeStats.bySkillId.get(recId)?.outcomeBoost ?? 0
    const radarRec = radar.recommendations.find(r => r.id === recId)
    const baseScore = local ? 0.42 : (radarRec ? radarRec.confidence * 0.4 : 0.28)
    const stage = classifyStage(recId, local?.domain ?? repo?.category, repo?.description ?? '')
    const io = stageIo(stage)
    addNode({
      skillId: recId,
      name: local?.name ?? repo?.name ?? recId,
      stage,
      role: roleForStage(stage, false),
      source: local ? (local.scope === 'project' ? 'project-skill' : 'local-installed') : 'market-suggested',
      installed: Boolean(local),
      platformId: local?.platformId,
      skillMdPath: local?.skillMdPath,
      score: Number((baseScore + boost).toFixed(4)),
      lexicalScore: 0,
      domainScore: Number(baseScore.toFixed(4)),
      outcomeBoost: boost,
      dependsOn: [],
      inputs: io.inputs,
      outputs: io.outputs,
      evidenceRequired: repo?.orchestration.requiredEvidence ?? radarRec?.requiredEvidence ?? [],
      fallback: radarRec?.fallback ?? 'Install from Cloud Skill Market or follow manual checklist.',
      rationale: local ? '领域策略/组合图推荐（本地已安装）' : '组合图推荐（可从云市场一键安装）',
    })
    if (!local) missingRecommended.push(recId)
  }

  // Cap active skills to maxSkills while never dropping policy-required nodes
  const requiredNodes = Array.from(nodesById.values()).filter(n => n.source === 'policy-required')
  const optionalNodes = Array.from(nodesById.values())
    .filter(n => n.source !== 'policy-required')
    .sort((a, b) => Number(b.installed) - Number(a.installed) || b.score - a.score || a.skillId.localeCompare(b.skillId))

  const selectedNodes = [
    ...requiredNodes,
    ...optionalNodes.slice(0, Math.max(0, maxSkills - requiredNodes.length)),
  ].sort((a, b) => stageIndex(a.stage) - stageIndex(b.stage) || b.score - a.score || a.skillId.localeCompare(b.skillId))

  // Build stage groups & acyclic edges
  const stages: ComposedSkillWorkflow['stages'] = []
  for (const stage of STAGE_ORDER) {
    const ids = selectedNodes.filter(n => n.stage === stage).map(n => n.skillId)
    if (ids.length > 0) stages.push({ stage, nodeIds: ids })
  }

  const edges: ComposedSkillEdge[] = []
  const edgeKeys = new Set<string>()
  const pushEdge = (from: string, to: string, reason: string) => {
    if (from === to) return
    const key = `${from}->${to}`
    if (edgeKeys.has(key)) return
    const fromNode = selectedNodes.find(n => n.skillId === from)
    const toNode = selectedNodes.find(n => n.skillId === to)
    if (!fromNode || !toNode) return
    // Enforce strict stage monotonicity to guarantee acyclicity
    if (stageIndex(fromNode.stage) > stageIndex(toNode.stage)) return
    if (fromNode.stage === toNode.stage && fromNode.score < toNode.score) return
    edgeKeys.add(key)
    edges.push({ from, to, reason })
    if (!toNode.dependsOn.includes(from)) toNode.dependsOn.push(from)
  }

  for (let i = 0; i < stages.length - 1; i += 1) {
    const fromPrimary = stages[i]!.nodeIds[0]!
    const toPrimary = stages[i + 1]!.nodeIds[0]!
    pushEdge(fromPrimary, toPrimary, `Stage progression ${stages[i]!.stage} -> ${stages[i + 1]!.stage}`)
  }

  const selectedIds = new Set(selectedNodes.map(n => n.skillId))
  for (const node of selectedNodes) {
    const repo = findRepoEntry(node.skillId)
    for (const partner of repo?.orchestration.combineWith ?? []) {
      if (selectedIds.has(partner) && partner !== node.skillId) {
        const partnerNode = selectedNodes.find(n => n.skillId === partner)!
        if (stageIndex(node.stage) < stageIndex(partnerNode.stage)) {
          pushEdge(node.skillId, partner, `combineWith(${node.skillId})`)
        }
      }
    }
  }

  assertAcyclic(selectedNodes, edges)

  const idHash = createHash('sha256').update(`${task}|${level}|${selectedNodes.map(n => n.skillId).join(',')}`).digest('hex').slice(0, 8)
  const detectedDomains = plan.intents.map(intent => ({ domain: intent.domain, score: intent.score }))
  const contextBudgetTokens = selectedNodes.reduce((sum, node) => sum + (node.installed ? 180 : 80), 0)

  const workflow: ComposedSkillWorkflow = {
    id: `swf-${idHash}`,
    task,
    level,
    generatedAt: new Date().toISOString(),
    detectedDomains,
    stages,
    nodes: selectedNodes,
    edges,
    missingRecommended: Array.from(new Set(missingRecommended)),
    contextBudgetTokens,
    totalCandidatesScanned: dynamicSearch.totalCandidatesScanned,
    promptBundle: '',
    workflowMarkdown: '',
    fallbackPolicy: '必选技能缺失时须记录原因与替代证据；可选技能未安装时可从云市场一键安装或直接跳过。',
  }

  workflow.workflowMarkdown = renderWorkflowMarkdown(workflow)
  workflow.promptBundle = renderPromptBundle(workflow)
  return workflow
}

export function toPlaybookDraft(workflow: ComposedSkillWorkflow): SkillPlaybookDraft {
  const shortTask = workflow.task.length > 28 ? `${workflow.task.slice(0, 26)}…` : workflow.task
  return {
    title: `组合工作流：${shortTask}`,
    summary: `${workflow.stages.map(s => s.stage).join(' → ')}（${workflow.nodes.length} 个技能，预估 ~${workflow.contextBudgetTokens} tokens）`,
    domain: 'explorer',
    subTab: 'skills',
    steps: workflow.stages.map(s => `${s.stage}: ${s.nodeIds.join(', ')}`),
    promptTemplate: workflow.promptBundle,
  }
}

export interface ExecuteComposedWorkflowOptions {
  dryRun?: boolean
  skillRegistry?: SkillRegistry
  skillExecutor?: SkillExecutor
  eventBus?: IEventBus
  scaleDir?: string
  recordOutcome?: boolean
}

export interface ExecuteComposedWorkflowResult {
  ok: boolean
  compositionId: string
  dryRun: boolean
  steps: Array<{
    skillId: string
    stage: SkillWorkflowStage
    mode: 'executor' | 'skill-file-instruction' | 'dry-run' | 'skipped-missing'
    success: boolean
    output?: unknown
    error?: string
  }>
}

export async function executeComposedWorkflow(
  workflow: ComposedSkillWorkflow,
  options: ExecuteComposedWorkflowOptions = {},
): Promise<ExecuteComposedWorkflowResult> {
  const dryRun = options.dryRun ?? true
  const ordered = topologicalOrderNodes(workflow)
  const steps: ExecuteComposedWorkflowResult['steps'] = []

  for (const node of ordered) {
    options.eventBus?.emit('workflow.step_started', {
      compositionId: workflow.id,
      skillId: node.skillId,
      stage: node.stage,
      dryRun,
    })

    if (!node.installed) {
      steps.push({ skillId: node.skillId, stage: node.stage, mode: 'skipped-missing', success: true })
      continue
    }
    if (dryRun) {
      steps.push({
        skillId: node.skillId,
        stage: node.stage,
        mode: 'dry-run',
        success: true,
        output: node.skillMdPath ? `Read ${node.skillMdPath}` : `Execute ${node.skillId}`,
      })
      continue
    }

    const registered = options.skillRegistry?.get(node.skillId)
    if (registered && options.skillExecutor && registered.execution.type !== 'skill-file') {
      const execRes: SkillExecutionResult = await options.skillExecutor.execute(node.skillId, { task: workflow.task })
      steps.push({
        skillId: node.skillId,
        stage: node.stage,
        mode: 'executor',
        success: execRes.success,
        output: execRes.output,
        error: execRes.error,
      })
    } else {
      steps.push({
        skillId: node.skillId,
        stage: node.stage,
        mode: 'skill-file-instruction',
        success: true,
        output: node.skillMdPath ? `Instruct agent to load ${node.skillMdPath}` : `Use skill ${node.skillId}`,
      })
    }
  }

  const ok = steps.every(s => s.success)
  if (options.recordOutcome && options.scaleDir && !dryRun) {
    recordSkillOutcome(options.scaleDir, {
      compositionId: workflow.id,
      domain: workflow.detectedDomains[0]?.domain ?? 'general',
      skillIds: workflow.nodes.filter(n => n.installed).map(n => n.skillId),
      success: ok,
      gatePassed: ok,
    })
  }

  return { ok, compositionId: workflow.id, dryRun, steps }
}
