import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decodeFileUriToPath, detectCurrentAgentHost, scanHostDiscovery, scanHostWorkspaces } from '../../src/dashboard/HostWorkspaceScanner.js'

let tmpRoot: string
let tmpHome: string
let tmpAppData: string

describe('HostWorkspaceScanner', () => {
  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), `scale-host-scan-${Date.now()}-`))
    tmpHome = join(tmpRoot, 'home')
    tmpAppData = join(tmpRoot, 'appdata')
    mkdirSync(tmpHome, { recursive: true })
    mkdirSync(tmpAppData, { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('discovers workspaces across Trae, VS Code, Claude Code, and Codex while filtering home and plugin dirs', () => {
    const projTrae = join(tmpRoot, '开发项目', 'alpha-app')
    const projClaude = join(tmpRoot, 'beta-service')
    const projCodex = join(tmpRoot, 'gamma-cli')
    const fakePlugin = join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine')

    for (const dir of [projTrae, projClaude, projCodex, fakePlugin]) {
      mkdirSync(dir, { recursive: true })
    }
    mkdirSync(join(projTrae, '.git'), { recursive: true })
    mkdirSync(join(projClaude, '.scale'), { recursive: true })

    // Trae CN storage.json using encoded file:/// URI
    const traeGlobal = join(tmpAppData, 'Trae CN', 'User', 'globalStorage')
    mkdirSync(traeGlobal, { recursive: true })
    const encodedTraeUri = `file:///${resolve(projTrae).replace(/\\/g, '/').replace(/^([a-zA-Z]):/, (_, d: string) => `${d}%3A`).split('/').map(seg => seg.includes('%3A') ? seg : encodeURIComponent(seg)).join('/')}`
    writeFileSync(join(traeGlobal, 'storage.json'), JSON.stringify({
      profileAssociations: {
        workspaces: {
          [encodedTraeUri]: 'default',
          [`file:///${resolve(tmpHome).replace(/\\/g, '/')}`]: 'home-should-be-filtered',
        },
      },
    }), 'utf-8')

    // VS Code workspaceStorage
    const codeWs = join(tmpAppData, 'Code', 'User', 'workspaceStorage', 'hash-1')
    mkdirSync(codeWs, { recursive: true })
    writeFileSync(join(codeWs, 'workspace.json'), JSON.stringify({ folder: encodedTraeUri }), 'utf-8')

    // Claude Code ~/.claude.json
    writeFileSync(join(tmpHome, '.claude.json'), JSON.stringify({
      projects: {
        [projClaude]: { allowedTools: [] },
        [fakePlugin]: { allowedTools: [] },
      },
    }), 'utf-8')

    // Codex ~/.codex/config.toml
    mkdirSync(join(tmpHome, '.codex'), { recursive: true })
    writeFileSync(join(tmpHome, '.codex', 'config.toml'), `[projects."${projCodex}"]\ntrust_level = "trusted"\n`, 'utf-8')

    const found = scanHostWorkspaces({
      homeDir: tmpHome,
      appDataDir: tmpAppData,
      registeredDirs: [projClaude],
    })

    const dirs = found.map(w => resolve(w.projectDir))
    expect(dirs).toContain(resolve(projTrae))
    expect(dirs).toContain(resolve(projClaude))
    expect(dirs).toContain(resolve(projCodex))
    expect(dirs).not.toContain(resolve(tmpHome))
    expect(dirs).not.toContain(resolve(fakePlugin))

    const traeItem = found.find(w => resolve(w.projectDir) === resolve(projTrae))
    expect(traeItem?.sources).toContain('trae')
    expect(traeItem?.sources).toContain('vscode')
    expect(traeItem?.hasGit).toBe(true)

    const claudeItem = found.find(w => resolve(w.projectDir) === resolve(projClaude))
    expect(claudeItem?.registered).toBe(true)
    expect(claudeItem?.hasScale).toBe(true)
  })

  it('decodes Windows and POSIX file URIs cleanly', () => {
    expect(decodeFileUriToPath('/tmp/my-repo')).toBe('/tmp/my-repo')
    if (process.platform === 'win32') {
      expect(decodeFileUriToPath('file:///c%3A/foo%20bar/baz')).toBe('c:\\foo bar\\baz')
    }
  })

  it('isolates Antigravity, DSH (skipping subagents), and expands VS Code multi-root workspace.json cleanly', () => {
    const agyRepo = join(tmpRoot, 'agy-proj')
    const dshRepo = join(tmpRoot, 'dsh-proj')
    const subRepo = join(tmpRoot, 'sub-proj')
    const multiA = join(tmpRoot, 'multi-a')
    const multiB = join(tmpRoot, 'multi-b')
    for (const d of [agyRepo, dshRepo, subRepo, multiA, multiB]) mkdirSync(d, { recursive: true })

    // 1. Antigravity annotations + presence/*.lock + transcript.jsonl head
    const convId = '11111111-2222-3333-4444-555555555555'
    const agyRoot = join(tmpHome, '.gemini', 'antigravity')
    mkdirSync(join(agyRoot, 'annotations'), { recursive: true })
    mkdirSync(join(agyRoot, 'presence'), { recursive: true })
    mkdirSync(join(agyRoot, 'brain', convId, '.system_generated', 'logs'), { recursive: true })
    writeFileSync(join(agyRoot, 'annotations', `${convId}.pbtxt`), 'title:"重构工作台" last_user_view_time:{seconds:1796638034 nanos:0}\n', 'utf-8')
    writeFileSync(join(agyRoot, 'presence', `${convId}.lock`), '1234', 'utf-8')
    writeFileSync(
      join(agyRoot, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl'),
      JSON.stringify({ type: 'user', text: `Active Workspaces:\n- ${agyRepo}\n` }) + '\n',
      'utf-8',
    )

    // 2. DSH projects.json + overview-cache.v3 (main + subagent filtered) + session_projcache
    const dshRoot = join(tmpHome, '.dsh')
    mkdirSync(join(dshRoot, 'ai-team', 'desktop'), { recursive: true })
    mkdirSync(join(dshRoot, 'storages', 'dsh-context', 'overview-cache.v3'), { recursive: true })
    mkdirSync(join(dshRoot, 'storages', 'session_projcache', 'sessions'), { recursive: true })
    writeFileSync(join(dshRoot, 'ai-team', 'desktop', 'projects.json'), JSON.stringify({
      projects: [{ id: 'p1', name: 'dsh-proj', createdAt: 1790000000, workspacePath: dshRepo }],
    }), 'utf-8')
    writeFileSync(join(dshRoot, 'storages', 'dsh-context', 'overview-cache.v3', 'shard-00.json'), JSON.stringify({
      sessions: [
        {
          identity: { mtimeMs: 1796000000000 },
          materialization: {
            facts: { id: 'dsh-main-1', cwd: dshRepo, origin: 'desktop' },
            values: { title: 'DSH 主会话', contextTimeline: { model: 'claude-4', provider: 'anthropic' } },
          },
        },
        {
          identity: { mtimeMs: 1796000000000 },
          materialization: {
            facts: { id: 'dsh-sub-1', cwd: subRepo, origin: 'subagent', parentSession: 'dsh-main-1' },
            values: { title: '不应出现的子智能体' },
          },
        },
      ],
    }), 'utf-8')

    // 3. VS Code multi-root workspace.json
    const codeGlobal = join(tmpAppData, 'Code', 'User', 'globalStorage')
    const multiWsFile = join(tmpAppData, 'Code', 'Workspaces', '100', 'workspace.json')
    mkdirSync(codeGlobal, { recursive: true })
    mkdirSync(join(tmpAppData, 'Code', 'Workspaces', '100'), { recursive: true })
    writeFileSync(multiWsFile, JSON.stringify({
      folders: [{ path: multiA }, { path: multiB }],
    }), 'utf-8')
    const encodedWsUri = `file:///${resolve(multiWsFile).replace(/\\/g, '/').replace(/^([a-zA-Z]):/, (_, d: string) => `${d}%3A`)}`
    writeFileSync(join(codeGlobal, 'storage.json'), JSON.stringify({
      profileAssociations: { workspaces: { [encodedWsUri]: 'default' } },
    }), 'utf-8')

    expect(detectCurrentAgentHost({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:4200' })).toBe('antigravity')
    expect(detectCurrentAgentHost({ DSH_SESSION_ID: 's1' })).toBe('dsh')

    const snap = scanHostDiscovery({
      homeDir: tmpHome,
      appDataDir: tmpAppData,
      env: { ANTIGRAVITY_HOME: agyRoot },
    })
    expect(snap.currentHostId).toBe('antigravity')

    const agyGroup = snap.hosts.find(h => h.hostId === 'antigravity')
    expect(agyGroup?.sessions[0]?.title).toBe('重构工作台')
    expect(agyGroup?.sessions[0]?.active).toBe(true)
    expect(agyGroup?.workspaces.map(w => resolve(w.projectDir))).toContain(resolve(agyRepo))

    const dshGroup = snap.hosts.find(h => h.hostId === 'dsh')
    expect(dshGroup?.sessions.map(s => s.id)).toEqual(['dsh-main-1'])
    expect(dshGroup?.workspaces.map(w => resolve(w.projectDir))).toContain(resolve(dshRepo))
    expect(dshGroup?.workspaces.map(w => resolve(w.projectDir))).not.toContain(resolve(subRepo))

    const codeGroup = snap.hosts.find(h => h.hostId === 'vscode')
    expect(codeGroup?.workspaces.map(w => resolve(w.projectDir))).toContain(resolve(multiA))
    expect(codeGroup?.workspaces.map(w => resolve(w.projectDir))).toContain(resolve(multiB))
  })
})
