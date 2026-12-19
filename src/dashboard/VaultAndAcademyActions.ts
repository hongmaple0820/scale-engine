// SCALE Engine — App Actions for Encrypted Vault Hub & Human+AI Learning Academy
// 独立路由分发模块，保持 mcpAppDashboard.ts 精简高内聚。

import {
  buildVaultZeroSecretAiPrompt,
  deleteVaultCatalogItem,
  generateStrongSecret,
  revealVaultCatalogSecret,
  saveVaultCatalogItem,
} from '../security/VaultCatalogStore.js'
import {
  buildAcademyCoachPrompt,
  deleteAcademyCard,
  deleteAcademyPath,
  reviewAcademyCard,
  saveAcademyCard,
  saveAcademyPath,
  seedAcademyTemplate,
  updateAcademyMilestone,
} from '../knowledge/HumanAcademyStore.js'
import { addMemoryNodeAction } from './KnowledgeStudioFacade.js'
import type { VaultItemCategory } from '../shared/vaultTypes.js'
import type { AcademyDomainTag, AcademyReviewRating, MilestoneStatus } from '../shared/academyTypes.js'

function optStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

export function tryHandleVaultAndAcademyAction(
  action: string,
  args: Record<string, unknown>,
  ctx: { homeDir?: string; activeDir: string | null; scaleDir?: string; refreshState: () => unknown },
): Record<string, unknown> | null {
  // ---- Encrypted Credential Vault Hub ----
  if (action === 'vault_save_item') {
    const rawTags = Array.isArray(args.tags)
      ? args.tags.map(String)
      : typeof args.tags === 'string'
        ? args.tags.split(',').map(s => s.trim()).filter(Boolean)
        : undefined
    const item = saveVaultCatalogItem(
      {
        id: optStr(args.id),
        title: String(args.title ?? ''),
        category: (optStr(args.category) ?? 'website') as VaultItemCategory,
        provider: optStr(args.provider),
        hostOrUrl: optStr(args.hostOrUrl),
        port: typeof args.port === 'number' ? args.port : Number(args.port) || undefined,
        username: optStr(args.username),
        envVarName: optStr(args.envVarName),
        keyPathHint: optStr(args.keyPathHint),
        jumpHost: optStr(args.jumpHost),
        region: optStr(args.region),
        databaseName: optStr(args.databaseName),
        projectScope: optStr(args.projectScope),
        tags: rawTags,
        notes: optStr(args.notes),
        secretPlaintext: typeof args.secretPlaintext === 'string' ? args.secretPlaintext : undefined,
        secondarySecretPlaintext: typeof args.secondarySecretPlaintext === 'string' ? args.secondarySecretPlaintext : undefined,
        rotationDays: typeof args.rotationDays === 'number' ? args.rotationDays : Number(args.rotationDays) || undefined,
      },
      { homeDir: ctx.homeDir },
    )
    return { ok: true, action, vaultItem: item, state: ctx.refreshState() }
  }

  if (action === 'vault_delete_item') {
    const id = optStr(args.id)
    if (!id) throw new Error('id is required')
    const res = deleteVaultCatalogItem(id, { homeDir: ctx.homeDir })
    return { ok: res.removed, action, ...res, state: ctx.refreshState() }
  }

  if (action === 'vault_reveal_secret') {
    const id = optStr(args.id)
    if (!id) throw new Error('id is required')
    const revealed = revealVaultCatalogSecret(id, { homeDir: ctx.homeDir })
    return { ok: true, action, vaultRevealed: revealed }
  }

  if (action === 'vault_build_ai_prompt') {
    const id = optStr(args.id)
    if (!id) throw new Error('id is required')
    const vaultPrompt = buildVaultZeroSecretAiPrompt(id, { homeDir: ctx.homeDir, taskGoal: optStr(args.taskGoal) })
    return { ok: true, action, vaultPrompt }
  }

  if (action === 'vault_generate_secret') {
    const len = typeof args.length === 'number' ? args.length : 24
    const symbols = args.includeSymbols !== false
    return { ok: true, action, generatedSecret: generateStrongSecret(len, symbols) }
  }

  // ---- Human + AI Co-Learning Academy ----
  if (action === 'academy_seed_template') {
    const templateId = optStr(args.templateId)
    if (!templateId) throw new Error('templateId is required')
    const path = seedAcademyTemplate(templateId, ctx.homeDir)
    return { ok: true, action, academyPath: path, state: ctx.refreshState() }
  }

  if (action === 'academy_save_path') {
    const path = saveAcademyPath(
      {
        id: optStr(args.id),
        title: String(args.title ?? ''),
        domain: (optStr(args.domain) ?? 'ai-engineering') as AcademyDomainTag,
        level: (optStr(args.level) ?? 'intermediate') as 'beginner' | 'intermediate' | 'advanced',
        summary: optStr(args.summary),
      },
      ctx.homeDir,
    )
    return { ok: true, action, academyPath: path, state: ctx.refreshState() }
  }

  if (action === 'academy_update_milestone') {
    const pathId = optStr(args.pathId)
    const milestoneId = optStr(args.milestoneId)
    if (!pathId || !milestoneId) throw new Error('pathId and milestoneId are required')
    const path = updateAcademyMilestone(
      pathId,
      milestoneId,
      {
        status: optStr(args.status) as MilestoneStatus | undefined,
        note: typeof args.note === 'string' ? args.note : undefined,
      },
      ctx.homeDir,
    )
    return { ok: true, action, academyPath: path, state: ctx.refreshState() }
  }

  if (action === 'academy_delete_path') {
    const pathId = optStr(args.pathId) ?? optStr(args.id)
    if (!pathId) throw new Error('pathId is required')
    const res = deleteAcademyPath(pathId, ctx.homeDir)
    return { ok: res.removed, action, ...res, state: ctx.refreshState() }
  }

  if (action === 'academy_save_card') {
    const rawTags = Array.isArray(args.tags)
      ? args.tags.map(String)
      : typeof args.tags === 'string'
        ? args.tags.split(',').map(s => s.trim()).filter(Boolean)
        : undefined
    const card = saveAcademyCard(
      {
        id: optStr(args.id),
        pathId: optStr(args.pathId),
        domain: (optStr(args.domain) ?? 'ai-engineering') as AcademyDomainTag,
        title: String(args.title ?? ''),
        question: String(args.question ?? ''),
        answer: String(args.answer ?? ''),
        feynmanNote: typeof args.feynmanNote === 'string' ? args.feynmanNote : undefined,
        sourceRef: optStr(args.sourceRef),
        tags: rawTags,
      },
      ctx.homeDir,
    )
    return { ok: true, action, academyCard: card, state: ctx.refreshState() }
  }

  if (action === 'academy_review_card') {
    const cardId = optStr(args.cardId) ?? optStr(args.id)
    const ratingNum = Number(args.rating)
    if (!cardId || ![1, 2, 3, 4].includes(ratingNum)) throw new Error('valid cardId and rating (1-4) are required')
    const card = reviewAcademyCard(cardId, ratingNum as AcademyReviewRating, {
      feynmanNote: typeof args.feynmanNote === 'string' ? args.feynmanNote : undefined,
      homeDir: ctx.homeDir,
    })
    return { ok: true, action, academyCard: card, state: ctx.refreshState() }
  }

  if (action === 'academy_delete_card') {
    const cardId = optStr(args.cardId) ?? optStr(args.id)
    if (!cardId) throw new Error('cardId is required')
    const res = deleteAcademyCard(cardId, ctx.homeDir)
    return { ok: res.removed, action, ...res, state: ctx.refreshState() }
  }

  if (action === 'academy_build_coach_prompt') {
    const mode = (optStr(args.mode) ?? 'feynman') as 'feynman' | 'research' | 'practice'
    const coachPrompt = buildAcademyCoachPrompt({
      mode,
      topic: String(args.topic ?? ''),
      question: optStr(args.question),
      answer: optStr(args.answer),
      feynmanNote: optStr(args.feynmanNote),
      level: optStr(args.level),
    })
    return { ok: true, action, academyCoachPrompt: coachPrompt }
  }

  if (action === 'academy_promote_to_memory') {
    if (!ctx.activeDir) throw new Error('active projectDir is required')
    const title = optStr(args.title)
    const summary = optStr(args.summary)
    if (!title || !summary) throw new Error('title and summary are required')
    const node = addMemoryNodeAction({
      projectDir: ctx.activeDir,
      scaleDir: ctx.scaleDir,
      title,
      summary,
      type: 'decision',
    })
    return { ok: true, action, memoryNode: node, state: ctx.refreshState() }
  }

  return null
}
