import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeContextDiet, estimateTextTokens } from '../../src/dashboard/ContextDietAnalyzer.js'
import {
  deleteStudioPlaybook,
  listStudioPlaybooks,
  saveStudioPlaybook,
} from '../../src/dashboard/PlaybookRegistry.js'

describe('ContextDietAnalyzer & PlaybookRegistry', () => {
  let tmpRoot = ''
  let homeDir = ''
  let projectDir = ''

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'scale-diet-pb-'))
    homeDir = join(tmpRoot, 'home')
    projectDir = join(tmpRoot, 'proj')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(projectDir, { recursive: true })
  })

  afterEach(() => {
    if (tmpRoot && existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('estimates CJK/Latin tokens, detects bloated rules and MCP overhead without exposing secrets', () => {
    expect(estimateTextTokens('')).toBe(0)
    expect(estimateTextTokens('严格遵守工程规范')).toBeGreaterThan(8)

    writeFileSync(join(projectDir, 'AGENTS.md'), '# Agents\n' + '规则约束段落示例 '.repeat(350), 'utf-8')
    writeFileSync(join(projectDir, 'CLAUDE.md'), '# Claude\n精简入口', 'utf-8')
    mkdirSync(join(projectDir, '.scale', 'skills', 'code-review'), { recursive: true })
    writeFileSync(join(projectDir, '.scale', 'skills', 'code-review', 'SKILL.md'), '# Skill\n审核检查清单', 'utf-8')
    writeFileSync(join(projectDir, '.mcp.json'), JSON.stringify({
      mcpServers: {
        a: { command: 'node', env: { SECRET_ENV: 'should-never-appear' } },
        b: { command: 'node' },
        c: { command: 'node' },
        d: { command: 'node' },
        disabledOne: { command: 'node', disabled: true },
      },
    }), 'utf-8')

    const report = analyzeContextDiet({
      projectDir,
      homeDir,
      savedTokens7d: 4200,
      cacheSavedTokens7d: 1800,
    })

    expect(report.totalFilesScanned).toBeGreaterThanOrEqual(4)
    expect(report.savedTokens7d).toBe(4200)
    expect(report.estimatedStaticTokens).toBeGreaterThan(2500)
    const agentsItem = report.items.find(i => i.label === 'AGENTS.md')
    expect(agentsItem?.status).toBe('bloated')
    const mcpItem = report.items.find(i => i.category === 'mcp')
    expect(mcpItem?.estimatedTokens).toBe(4 * 350)
    expect(mcpItem?.status).toBe('warn')
    expect(JSON.stringify(report)).not.toContain('should-never-appear')
    expect(report.recommendations.length).toBeGreaterThanOrEqual(2)
  })

  it('lists 6 builtin playbooks, saves/deletes custom playbooks, and protects builtins', () => {
    const initial = listStudioPlaybooks({ homeDir })
    expect(initial).toHaveLength(6)
    expect(initial.every(p => p.builtin)).toBe(true)

    const saved = saveStudioPlaybook({
      homeDir,
      title: '发版前全量检查',
      summary: '一键完成 typecheck/build/manifest 核对',
      domain: 'delivery',
      subTab: 'workflow',
      steps: ['typecheck', 'build', 'verify-manifest'],
      promptTemplate: '在 {{projectDir}} 运行发版前检查',
    })
    expect(saved.playbook.builtin).toBe(false)
    expect(saved.playbooks).toHaveLength(7)

    expect(() => saveStudioPlaybook({ homeDir, id: 'delivery', title: 'x', promptTemplate: 'y' })).toThrow()
    expect(() => deleteStudioPlaybook({ homeDir, id: 'delivery' })).toThrow()

    const del = deleteStudioPlaybook({ homeDir, id: saved.playbook.id })
    expect(del.deleted).toBe(true)
    expect(del.playbooks).toHaveLength(6)
  })
})
