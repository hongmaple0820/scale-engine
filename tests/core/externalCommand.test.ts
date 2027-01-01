import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearExternalCommandCache,
  externalCommandExists,
  inspectCliSupplyChainArgs,
  inspectExternalCommandTrust,
  resolveExternalCommandPath,
  runExternalCommandSync,
} from '../../src/core/ExternalCommand.js'
import { safeRmSync } from '../helpers/fs.js'

const originalPlatform = process.platform
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform })
  clearExternalCommandCache()
  while (tempDirs.length > 0) {
    safeRmSync(tempDirs.pop()!)
  }
})

describe('ExternalCommand', () => {
  it('resolves node and rejects missing binaries in-process for default runtime', () => {
    const resolved = resolveExternalCommandPath('node')
    expect(resolved).toBeTruthy()
    expect(resolved ? existsSync(resolved) : false).toBe(true)
    expect(resolveExternalCommandPath('definitely-nonexistent-scale-cli-binary-9f8a')).toBeNull()
    expect(externalCommandExists('definitely-nonexistent-scale-cli-binary-9f8a')).toBe(false)
  })

  it('resolves the first lookup hit for an external command', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const execFileSync = vi.fn(() => 'C:\\tools\\gbrain.cmd\r\nC:\\backup\\gbrain.cmd\r\n')

    const resolved = resolveExternalCommandPath('gbrain', {
      execFileSync: execFileSync as unknown as typeof import('node:child_process').execFileSync,
      spawnSync: vi.fn() as unknown as typeof import('node:child_process').spawnSync,
    })

    expect(resolved).toBe('C:\\tools\\gbrain.cmd')
    expect(externalCommandExists('gbrain', {
      execFileSync: execFileSync as unknown as typeof import('node:child_process').execFileSync,
      spawnSync: vi.fn() as unknown as typeof import('node:child_process').spawnSync,
    })).toBe(true)
  })

  it('uses spawnSync for Windows cmd shims so batch wrappers are executable', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const execFileSync = vi.fn(() => 'C:\\Users\\li\\.local\\bin\\gbrain.cmd\r\n')
    const spawnSync = vi.fn(() => ({ status: 0, stdout: 'gbrain 0.37.11.0', stderr: '' }))

    const output = runExternalCommandSync('gbrain', ['--version'], { encoding: 'utf8' }, {
      execFileSync: execFileSync as unknown as typeof import('node:child_process').execFileSync,
      spawnSync: spawnSync as unknown as typeof import('node:child_process').spawnSync,
    })

    expect(output).toBe('gbrain 0.37.11.0')
    expect(spawnSync).toHaveBeenCalledWith(
      expect.any(String),
      ['/d', '/c', 'call', 'C:\\Users\\li\\.local\\bin\\gbrain.cmd', '--version'],
      expect.objectContaining({ shell: false, encoding: 'utf8' }),
    )
  })

  it('detects PATH hijacking in temp dir, Downloads dir, and project root while trusting system node and node_modules/.bin', () => {
    // 1. 真实系统 node 必须可信
    const nodeTrust = inspectExternalCommandTrust('node')
    expect(nodeTrust.trusted).toBe(true)
    expect(nodeTrust.status).toBe('trusted')

    // 2. 临时目录伪造二进制必须拦截
    const fakeTmpBin = join(makeTempDir('scale-hijack-'), 'git.exe')
    writeFileSync(fakeTmpBin, 'fake', 'utf8')
    const tmpReport = inspectExternalCommandTrust('git', { resolvedPath: fakeTmpBin })
    expect(tmpReport.trusted).toBe(false)
    expect(tmpReport.status).toBe('untrusted-location')
    expect(tmpReport.reasons.some(r => r.includes('临时目录'))).toBe(true)

    // 3. Downloads 目录伪造二进制必须拦截
    const fakeHome = makeTempDir('scale-home-')
    const dlBin = join(fakeHome, 'Downloads', 'rg')
    mkdirSync(join(fakeHome, 'Downloads'), { recursive: true })
    writeFileSync(dlBin, 'fake', 'utf8')
    const dlReport = inspectExternalCommandTrust('rg', {
      resolvedPath: dlBin,
      homeDir: fakeHome,
      trustedDirs: [],
    })
    expect(dlReport.trusted).toBe(false)
    expect(dlReport.reasons.some(r => r.includes('下载目录'))).toBe(true)

    // 4. 项目根目录下伪造裸命令 git 必须拦截，但 node_modules/.bin 下的合法垫片在非临时根下放行
    const projRoot = join(fakeHome, 'workspace')
    mkdirSync(join(projRoot, 'node_modules', '.bin'), { recursive: true })
    const fakeProjGit = join(projRoot, 'git')
    writeFileSync(fakeProjGit, 'evil', 'utf8')
    const projHijack = inspectExternalCommandTrust('git', {
      cwd: projRoot,
      resolvedPath: fakeProjGit,
    })
    expect(projHijack.trusted).toBe(false)
    expect(projHijack.reasons.some(r => r.includes('PATH 劫持'))).toBe(true)

    // 显式 trustedDirs 白名单放行
    const explicitTrusted = inspectExternalCommandTrust('git', {
      cwd: projRoot,
      resolvedPath: fakeProjGit,
      trustedDirs: [projRoot],
    })
    expect(explicitTrusted.trusted).toBe(true)
  })

  it('downgrades o+w to warning only for GitHub Actions RUNNER_TOOL_CACHE while blocking all other POSIX world-writable binaries', () => {
    const hostedNode = '/opt/hostedtoolcache/node/22.24.0/x64/bin/node'
    const otherBin = '/usr/local/bin/custom-cli'
    const worldWritableMode = () => 0o100777

    // 1. GitHub Actions 托管工具缓存内 o+w 降级为 warning 并放行
    const ghaHosted = inspectExternalCommandTrust('node', {
      platform: 'linux',
      resolvedPath: hostedNode,
      env: { GITHUB_ACTIONS: 'true', RUNNER_TOOL_CACHE: '/opt/hostedtoolcache' },
      statMode: worldWritableMode,
    })
    expect(ghaHosted.trusted).toBe(true)
    expect(ghaHosted.status).toBe('trusted')
    expect(ghaHosted.reasons).toEqual([])
    expect(ghaHosted.warnings.some(w => w.includes('GitHub Actions'))).toBe(true)

    // 2. 即使在 GitHub Actions 中，工具缓存外的 o+w 依然严格阻断
    const ghaOutside = inspectExternalCommandTrust('custom-cli', {
      platform: 'linux',
      resolvedPath: otherBin,
      env: { GITHUB_ACTIONS: 'true', RUNNER_TOOL_CACHE: '/opt/hostedtoolcache' },
      statMode: worldWritableMode,
    })
    expect(ghaOutside.trusted).toBe(false)
    expect(ghaOutside.status).toBe('world-writable')

    // 3. 非 GitHub Actions 环境下，/opt/hostedtoolcache 的 o+w 依然严格阻断
    const localHosted = inspectExternalCommandTrust('node', {
      platform: 'linux',
      resolvedPath: hostedNode,
      env: {},
      statMode: worldWritableMode,
    })
    expect(localHosted.trusted).toBe(false)
    expect(localHosted.status).toBe('world-writable')
  })

  it('detects unpinned @latest tags, unpinned package runners, and 1-edit typosquatting', () => {
    const latestFindings = inspectCliSupplyChainArgs('npx', ['-y', '@openai/codex@latest'])
    expect(latestFindings.some(f => f.ruleId === 'unpinned-latest')).toBe(true)

    const pinnedFindings = inspectCliSupplyChainArgs('npx', ['-y', '@openai/codex@0.25.0'])
    expect(pinnedFindings).toHaveLength(0)

    const unpinnedRunner = inspectCliSupplyChainArgs('uvx', ['ruff'])
    expect(unpinnedRunner.some(f => f.ruleId === 'unpinned-package')).toBe(true)

    const typoFindings = inspectCliSupplyChainArgs('npx', ['-y', 'playwrigh@1.0.0'])
    expect(typoFindings.some(f => f.ruleId === 'typosquat-suspect' && f.action === 'block')).toBe(true)
  })

  it('blocks hijacked binaries when guardPathHijack=true and injects sanitized anti-telemetry env when envProfile is set', () => {
    const fakeTmpBin = join(makeTempDir('scale-ext-guard-'), 'fake-cli.cmd')
    writeFileSync(fakeTmpBin, '@echo off', 'utf8')
    const execFileSync = vi.fn(() => `${fakeTmpBin}\r\n`)
    const spawnSync = vi.fn(() => ({ status: 0, stdout: 'ok', stderr: '' }))

    expect(() =>
      runExternalCommandSync(
        'fake-cli',
        ['--version'],
        { guardPathHijack: true },
        {
          execFileSync: execFileSync as unknown as typeof import('node:child_process').execFileSync,
          spawnSync: spawnSync as unknown as typeof import('node:child_process').spawnSync,
        },
      ),
    ).toThrow(/PATH 安全校验拦截/)

    // 验证 envProfile 剥离宿主密钥并注入反遥测
    const captureExec = vi.fn((cmd: string) => (cmd === 'where.exe' || cmd === 'which' ? 'C:\\Program Files\\nodejs\\node.exe\r\n' : 'v22.0.0'))
    const secretKey = ['sk', 'proj', 'DoNotLeakToExternalCli1234567890'].join('-')
    runExternalCommandSync(
      'node',
      ['-v'],
      {
        envProfile: 'external-cli',
        env: { PATH: process.env.PATH, OPENAI_API_KEY: secretKey, LD_PRELOAD: '/tmp/bad.so' },
      },
      {
        execFileSync: captureExec as unknown as typeof import('node:child_process').execFileSync,
        spawnSync: vi.fn() as unknown as typeof import('node:child_process').spawnSync,
      },
    )
    const execCall = captureExec.mock.calls.find(call => Array.isArray(call[1]) && (call[1] as string[])[0] === '-v')
    const calledOpts = execCall?.[2] as { env?: Record<string, string> } | undefined
    expect(calledOpts?.env?.OPENAI_API_KEY).toBeUndefined()
    expect(calledOpts?.env?.LD_PRELOAD).toBeUndefined()
    expect(calledOpts?.env?.DO_NOT_TRACK).toBe('1')
    expect(calledOpts?.env?.NO_TELEMETRY).toBe('1')
  })
})
