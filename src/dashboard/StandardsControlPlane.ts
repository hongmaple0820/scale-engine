// SCALE Engine — Standards & Evolution Dashboard Control Plane
// 提供三层规范总览、23 种 Agent 全局同步状态、自定义规则 CRUD / 开关、进化候选审核与一键回滚 API。

import type { Hono } from 'hono'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { selectTargetGlobalAgents } from '../adapters/GlobalAgentRegistry.js'
import { SCALE_ENGINE_VERSION } from '../version.js'
import {
  addOrUpdateCustomRule,
  deleteCustomRule,
  loadStandardsBundle,
  setRuleEnabled,
  syncGlobalStandards,
  type RuleSeverity,
} from '../standards/GlobalStandardsManager.js'
import {
  appendLifecycleAudit,
  applyScaleEngineUpdate,
  checkScaleEngineUpdate,
  detectScaleInstallMode,
  executeGlobalAgentUninstall,
  inspectGlobalAgentStatus,
  installFromOfflineArchive,
  planGlobalAgentUninstall,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
  type ScaleCheckIntervalHours,
  type ScaleUpdateChannel,
  type ScaleUpdateSource,
} from '../standards/GlobalLifecycleManager.js'
import {
  listCandidates,
  proposeStandardCandidate,
  readEvolutionAuditLog,
  reviewCandidate,
  rollbackStandardsByAuditId,
  type ReviewDecision,
} from '../standards/StandardsEvolution.js'

export interface StandardsApiOptions {
  projectDir: string
  homeDir?: string
}

const BUILTIN_GATE_RULES = [
  { id: 'resource-temp-file-in-repo', title: '禁止仓库内写入临时脚本', stage: 'PreToolUse', defaultSeverity: 'block' },
  { id: 'security-hardcoded-secret', title: '禁止硬编码密钥/Token/密码', stage: 'PreToolUse', defaultSeverity: 'block' },
  { id: 'shield-dangerous-command', title: '高危破坏性命令阻断', stage: 'PreToolUse', defaultSeverity: 'block' },
  { id: 'ui-unsolicited-hint', title: '禁止原型外多余 UI 小字及内部术语', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'ui-hardcoded-business-value', title: '禁止前端写死业务金额与名次', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'code-function-complexity', title: '单函数 ≤80 行与嵌套 ≤3 层控制', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'code-missing-doc-comment', title: '新增公共方法/导出函数须写中文注释', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'code-duplicate-logic', title: '禁止大段重复代码，引导公共抽离', stage: 'Stop', defaultSeverity: 'block' },
]

/**
 * 在 Dashboard Hono 实例上挂载 /api/standards/* 路由。
 */
export function registerStandardsApi(app: Hono, options: StandardsApiOptions): void {
  const homeDir = options.homeDir ?? homedir()

  app.get('/api/standards/overview', (c) => {
    const bundle = loadStandardsBundle({ projectDir: options.projectDir, homeDir })
    const allAgents = selectTargetGlobalAgents({ all: true, homeDir })
    const candidates = listCandidates({ homeDir })
    const audits = readEvolutionAuditLog(homeDir).slice(0, 20)
    const disabledSet = new Set(bundle.overrides.disabledRules)

    return c.json({
      constitution: {
        path: bundle.constitutionPath,
        bytes: Buffer.byteLength(bundle.constitutionBody, 'utf-8'),
        content: bundle.constitutionBody,
      },
      modules: bundle.modules.map(m => ({
        id: m.id,
        fileName: m.fileName,
        path: m.path,
        bytes: Buffer.byteLength(m.content, 'utf-8'),
        content: m.content,
      })),
      custom: {
        dir: bundle.customDir,
        localMarkdownPath: bundle.localMarkdownPath,
        localMarkdown: bundle.localMarkdown,
        overridesPath: bundle.overridesPath,
        disabledRules: bundle.overrides.disabledRules,
        customRules: bundle.overrides.customRules,
      },
      builtinGates: BUILTIN_GATE_RULES.map(rule => ({
        ...rule,
        enabled: !disabledSet.has(rule.id),
        severity: bundle.overrides.severityOverrides[rule.id] ?? rule.defaultSeverity,
      })),
      agents: allAgents.map(({ spec }) => ({
        ...inspectGlobalAgentStatus(spec, homeDir),
        ruleMergeMode: spec.ruleMergeMode,
        supportsHooks: spec.supportsHooks,
      })),
      lifecycle: {
        currentVersion: SCALE_ENGINE_VERSION,
        installMode: detectScaleInstallMode(),
        updatePolicy: readUpdatePolicy(homeDir),
        recentAudits: readLifecycleAuditLog(homeDir).slice(0, 15),
      },
      candidates,
      audits,
    })
  })

  app.get('/api/standards/custom', (c) => {
    const bundle = loadStandardsBundle({ projectDir: options.projectDir })
    return c.json({
      localMarkdownPath: bundle.localMarkdownPath,
      localMarkdown: bundle.localMarkdown,
      overrides: bundle.overrides,
    })
  })

  app.post('/api/standards/custom/markdown', async (c) => {
    const body = (await c.req.json()) as { content?: string }
    if (typeof body.content !== 'string') {
      return c.json({ error: 'content must be a string' }, 400)
    }
    const bundle = loadStandardsBundle({ projectDir: options.projectDir })
    writeFileSync(bundle.localMarkdownPath, body.content, 'utf-8')
    const syncReport = syncGlobalStandards()
    return c.json({ ok: true, syncReport })
  })

  app.post('/api/standards/custom', async (c) => {
    const body = (await c.req.json()) as {
      id?: string
      title?: string
      category?: string
      severity?: RuleSeverity
      guidance?: string
      pattern?: string
      enabled?: boolean
    }
    if (!body.id?.trim() || !body.title?.trim() || !body.guidance?.trim()) {
      return c.json({ error: 'id, title, and guidance are required' }, 400)
    }
    const severity: RuleSeverity =
      body.severity && ['block', 'warn', 'off'].includes(body.severity) ? body.severity : 'block'
    const result = addOrUpdateCustomRule({
      id: body.id.trim(),
      title: body.title.trim(),
      category: (body.category ?? 'custom').trim() || 'custom',
      severity,
      guidance: body.guidance.trim(),
      pattern: body.pattern?.trim() || undefined,
      enabled: body.enabled ?? true,
    })
    return c.json({ ok: true, ...result })
  })

  app.patch('/api/standards/custom/:id', async (c) => {
    const ruleId = c.req.param('id')
    const body = (await c.req.json()) as {
      title?: string
      category?: string
      severity?: RuleSeverity
      guidance?: string
      pattern?: string
      enabled?: boolean
    }
    const bundle = loadStandardsBundle()
    const existing = bundle.overrides.customRules.find(r => r.id === ruleId)
    if (!existing) return c.json({ error: `Rule "${ruleId}" not found` }, 404)

    const result = addOrUpdateCustomRule({
      id: existing.id,
      title: body.title?.trim() || existing.title,
      category: body.category?.trim() || existing.category,
      severity: body.severity && ['block', 'warn', 'off'].includes(body.severity) ? body.severity : existing.severity,
      guidance: body.guidance?.trim() || existing.guidance,
      pattern: typeof body.pattern === 'string' ? (body.pattern.trim() || undefined) : existing.pattern,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : existing.enabled,
    })
    return c.json({ ok: true, ...result })
  })

  app.delete('/api/standards/custom/:id', (c) => {
    const ruleId = c.req.param('id')
    const result = deleteCustomRule(ruleId)
    if (!result.removed) return c.json({ error: `Rule "${ruleId}" not found` }, 404)
    return c.json({ ok: true, ...result })
  })

  app.post('/api/standards/toggle', async (c) => {
    const body = (await c.req.json()) as { id?: string; enabled?: boolean }
    if (!body.id || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'id and boolean enabled are required' }, 400)
    }
    const result = setRuleEnabled(body.id, body.enabled)
    return c.json({ ok: true, ...result })
  })

  app.post('/api/standards/sync', async (c) => {
    let body: { all?: boolean; agents?: string[] } = {}
    try {
      body = (await c.req.json()) as { all?: boolean; agents?: string[] }
    } catch {
      body = {}
    }
    const report = syncGlobalStandards({
      all: Boolean(body.all),
      agents: Array.isArray(body.agents) && body.agents.length > 0 ? body.agents : undefined,
    })
    return c.json(report)
  })

  app.get('/api/standards/candidates', (c) => {
    const status = c.req.query('status')
    const items = listCandidates({ status: status ? (status as never) : undefined })
    return c.json({ candidates: items, audits: readEvolutionAuditLog().slice(0, 20) })
  })

  app.post('/api/standards/candidates/propose', async (c) => {
    const body = (await c.req.json()) as {
      title?: string
      category?: string
      severity?: RuleSeverity
      proposedRuleText?: string
      pattern?: string
      evidence?: string[]
    }
    if (!body.title?.trim() || !body.proposedRuleText?.trim()) {
      return c.json({ error: 'title and proposedRuleText are required' }, 400)
    }
    const candidate = proposeStandardCandidate({
      title: body.title.trim(),
      category: body.category?.trim() || 'custom',
      severity: body.severity === 'warn' ? 'warn' : 'block',
      proposedRuleText: body.proposedRuleText.trim(),
      pattern: body.pattern?.trim() || undefined,
      evidence: Array.isArray(body.evidence) ? body.evidence : [],
    })
    return c.json({ ok: true, candidate })
  })

  app.post('/api/standards/candidates/:id/review', async (c) => {
    const id = c.req.param('id')
    const body = (await c.req.json()) as {
      decision?: ReviewDecision
      editedText?: string
      rationale?: string
      reviewer?: string
    }
    if (!body.decision || !['approve', 'edit-approve', 'shadow', 'reject'].includes(body.decision)) {
      return c.json({ error: 'Valid decision (approve|edit-approve|shadow|reject) is required' }, 400)
    }
    try {
      const result = reviewCandidate(id, {
        decision: body.decision,
        editedText: body.editedText,
        rationale: body.rationale?.trim() || 'Dashboard review',
        reviewer: body.reviewer?.trim() || 'dashboard-user',
      })
      return c.json({ ok: true, ...result })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.post('/api/standards/rollback/:auditId', (c) => {
    const auditId = c.req.param('auditId')
    try {
      const result = rollbackStandardsByAuditId(auditId, { reviewer: 'dashboard-user' })
      return c.json({ ok: true, ...result })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.post('/api/standards/agents/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { agents?: string[]; all?: boolean }
    const agents = Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined
    const report = syncGlobalStandards({
      homeDir,
      all: Boolean(body.all),
      agents,
    })
    appendLifecycleAudit(homeDir, {
      action: 'install',
      target: agents ? agents.join(',') : (body.all ? 'all' : 'detected'),
      outcome: 'ok',
      detail: `synced=${report.syncedCount}/${report.totalSelected}`,
    })
    return c.json(report)
  })

  app.post('/api/standards/agents/uninstall-preview', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      agents?: string[]
      all?: boolean
      purgeCustom?: boolean
    }
    const agents = Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined
    const plan = planGlobalAgentUninstall({
      homeDir,
      agents,
      all: Boolean(body.all),
      purgeCustom: Boolean(body.purgeCustom),
    })
    return c.json(plan)
  })

  app.post('/api/standards/agents/uninstall', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      agents?: string[]
      all?: boolean
      purgeCustom?: boolean
    }
    const agents = Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined
    const result = executeGlobalAgentUninstall({
      homeDir,
      agents,
      all: Boolean(body.all),
      purgeCustom: Boolean(body.purgeCustom),
      dryRun: false,
    })
    return c.json(result, result.ok ? 200 : 500)
  })

  app.get('/api/standards/update/status', (c) => {
    return c.json({
      currentVersion: SCALE_ENGINE_VERSION,
      installMode: detectScaleInstallMode(),
      updatePolicy: readUpdatePolicy(homeDir),
      recentAudits: readLifecycleAuditLog(homeDir).slice(0, 15),
    })
  })

  app.post('/api/standards/update/check', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      channel?: ScaleUpdateChannel
      source?: ScaleUpdateSource
      force?: boolean
    }
    const channel: ScaleUpdateChannel | undefined =
      body.channel === 'beta' || body.channel === 'stable' ? body.channel : undefined
    const source: ScaleUpdateSource | undefined =
      body.source === 'github-release' || body.source === 'npm' ? body.source : undefined
    const result = await checkScaleEngineUpdate({ homeDir, channel, source, force: body.force !== false })
    return c.json(result)
  })

  app.post('/api/standards/update/policy', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      autoCheck?: boolean
      autoApply?: boolean
      channel?: ScaleUpdateChannel
      source?: ScaleUpdateSource
      checkIntervalHours?: ScaleCheckIntervalHours
    }
    const updated = saveUpdatePolicy({
      ...(typeof body.autoCheck === 'boolean' ? { autoCheck: body.autoCheck } : {}),
      ...(typeof body.autoApply === 'boolean' ? { autoApply: body.autoApply } : {}),
      ...(body.channel === 'beta' || body.channel === 'stable' ? { channel: body.channel } : {}),
      ...(body.source === 'github-release' || body.source === 'npm' ? { source: body.source } : {}),
      ...(body.checkIntervalHours === 6 || body.checkIntervalHours === 24 || body.checkIntervalHours === 168
        ? { checkIntervalHours: body.checkIntervalHours }
        : {}),
    }, homeDir)
    return c.json({ ok: true, updatePolicy: updated })
  })

  app.post('/api/standards/update/apply', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      channel?: ScaleUpdateChannel
      source?: ScaleUpdateSource | 'archive'
      archivePath?: string
      expectedSha256?: string
      dryRun?: boolean
    }
    const channel: ScaleUpdateChannel | undefined =
      body.channel === 'beta' || body.channel === 'stable' ? body.channel : undefined
    const source: ScaleUpdateSource | 'archive' | undefined =
      body.source === 'github-release' || body.source === 'npm' || body.source === 'archive'
        ? body.source
        : undefined
    const result = await applyScaleEngineUpdate({
      homeDir,
      channel,
      source,
      archivePath: typeof body.archivePath === 'string' && body.archivePath.trim() ? body.archivePath.trim() : undefined,
      expectedSha256: typeof body.expectedSha256 === 'string' && body.expectedSha256.trim() ? body.expectedSha256.trim() : undefined,
      dryRun: body.dryRun === true,
    })
    return c.json(result, result.ok || result.blockedByDevLink ? 200 : 500)
  })

  app.post('/api/standards/offline/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      archivePath?: string
      expectedSha256?: string
      agents?: string[]
      all?: boolean
      dryRun?: boolean
    }
    if (typeof body.archivePath !== 'string' || !body.archivePath.trim()) {
      return c.json({ error: 'archivePath is required' }, 400)
    }
    try {
      const result = installFromOfflineArchive({
        archivePath: body.archivePath.trim(),
        expectedSha256: typeof body.expectedSha256 === 'string' && body.expectedSha256.trim() ? body.expectedSha256.trim() : undefined,
        agents: Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined,
        all: Boolean(body.all),
        dryRun: body.dryRun === true,
        homeDir,
      })
      return c.json(result)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  // Keep readFileSync referenced cleanly if needed by future endpoints
  void readFileSync
}
