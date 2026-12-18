import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { PolicyCompiler } from '../../src/shield/PolicyCompiler.js'
import { shouldPatchShieldSettings } from '../../src/cli/shieldCommands.js'
import { resolveGitBinary } from '../../src/shield/CraftsmanshipGate.js'

const gitBin = resolveGitBinary() ?? 'git'

const dirs: string[] = []

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  dirs.length = 0
})

function runHook(projectDir: string, input: object): { exitCode: number; stderr: string; stdout: string } {
  const hookPath = join(projectDir, '.claude', 'hooks', 'shield-pre-tool.cjs')
  return runHookScript(hookPath, input)
}

function runHookScript(
  hookPath: string,
  input: object,
  envOverrides?: NodeJS.ProcessEnv,
): { exitCode: number; stderr: string; stdout: string } {
  const result = spawnSync(process.execPath, [hookPath, JSON.stringify(input)], {
    encoding: 'utf-8',
    timeout: 30000,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: envOverrides ? { ...process.env, ...envOverrides } : process.env,
  })
  const errorNote = result.error ? `\n[spawnSync error: ${result.error.message}]` : ''
  return {
    exitCode: result.status ?? 1,
    stderr: `${result.stderr ?? ''}${errorNote}`,
    stdout: result.stdout ?? '',
  }
}

describe('Shield E2E', () => {
  it('compiles default policy and generates hook scripts', () => {
    const dir = makeDir('shield-e2e-compile-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    const output = compiler.compile(dir)

    expect(output.hooks.length).toBeGreaterThan(0)
    expect(output.policyHash).toBeTruthy()

    // Combined hook must exist
    const combinedPath = join(dir, '.claude', 'hooks', 'shield-pre-tool.cjs')
    expect(existsSync(combinedPath)).toBe(true)

    // Hook content must contain policy hash
    const content = readFileSync(combinedPath, 'utf-8')
    expect(content).toContain(output.policyHash)
  })

  it('blocks rm -rf command via subprocess', () => {
    const dir = makeDir('shield-e2e-rmrf-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHook(dir, {
      session_id: 'test',
      cwd: dir,
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf /tmp/data' },
    })

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('SCALE SHIELD BLOCKED')
  })

  it('blocks git push --force via subprocess', () => {
    const dir = makeDir('shield-e2e-gitforce-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHook(dir, {
      session_id: 'test',
      cwd: dir,
      tool_name: 'Bash',
      tool_input: { command: 'git push --force origin main' },
    })

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('SCALE SHIELD BLOCKED')
  })

  it('blocks DROP TABLE via subprocess', () => {
    const dir = makeDir('shield-e2e-drop-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHook(dir, {
      session_id: 'test',
      cwd: dir,
      tool_name: 'Bash',
      tool_input: { command: 'DROP TABLE users' },
    })

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('SCALE SHIELD BLOCKED')
  })

  it('blocks Write to .scale/ path via subprocess', () => {
    const dir = makeDir('shield-e2e-write-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHook(dir, {
      session_id: 'test',
      cwd: dir,
      tool_name: 'Write',
      tool_input: { file_path: '.scale/policy.yaml' },
    })

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('SCALE SHIELD BLOCKED')
  })

  it('allows safe commands via subprocess', () => {
    const dir = makeDir('shield-e2e-safe-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const safeInputs = [
      { tool_name: 'Bash', tool_input: { command: 'npm test' } },
      { tool_name: 'Bash', tool_input: { command: 'git status' } },
      { tool_name: 'Bash', tool_input: { command: 'ls -la' } },
      { tool_name: 'Read', tool_input: { file_path: 'src/index.ts' } },
      { tool_name: 'Write', tool_input: { file_path: 'src/index.ts' } },
    ]

    for (const input of safeInputs) {
      const result = runHook(dir, { session_id: 'test', cwd: dir, ...input })
      expect(result.exitCode, JSON.stringify({ input, stderr: result.stderr })).toBe(0)
    }
  })

  it('warns instead of silently skipping unreadable gate state', () => {
    const dir = makeDir('shield-e2e-gate-state-warn-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    mkdirSync(join(dir, '.hook-state'), { recursive: true })
    writeFileSync(join(dir, '.hook-state', 'Stop.json'), '{not-json', 'utf-8')

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHook(dir, {
      session_id: 'test',
      cwd: dir,
      tool_name: 'Bash',
      tool_input: { command: 'git commit -m "test"' },
    })

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('SCALE SHIELD WARN')
    expect(result.stderr).toContain('Gate state check skipped')
  })

  it('warns instead of silently ignoring hook state write failures', () => {
    const dir = makeDir('shield-e2e-state-write-warn-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    const cwdFile = join(dir, 'not-a-directory')
    writeFileSync(cwdFile, 'file cwd', 'utf-8')

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHook(dir, {
      session_id: 'test',
      cwd: cwdFile,
      tool_name: 'Bash',
      tool_input: { command: 'git status' },
    })

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('SCALE SHIELD WARN')
    expect(result.stderr).toContain('Hook state write skipped')
  })

  it('warns instead of silently ignoring invalid custom rule patterns', () => {
    const dir = makeDir('shield-e2e-custom-pattern-warn-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    writeFileSync(join(dir, '.scale', 'policy.yaml'), `version: 1
rules:
  - id: custom-invalid
    description: Invalid custom regex
    hookType: PreToolUse
    matcher: Bash
    action: block
    conditions:
      - type: custom
        pattern: [
        message: invalid
settings:
  blockMode: strict
`)

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = runHookScript(join(dir, '.claude', 'hooks', 'shield-custom-invalid.cjs'), {
      session_id: 'test',
      cwd: dir,
      tool_name: 'Bash',
      tool_input: { command: 'git status' },
    })

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('SCALE SHIELD WARN')
    expect(result.stderr).toContain('Invalid custom rule pattern ignored')
  })

  it('verify detects tampered hook script', () => {
    const dir = makeDir('shield-e2e-tamper-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    const output = compiler.compile(dir)

    // Tamper with the hook — replace the policy hash to simulate tampering
    const hookPath = join(dir, '.claude', 'hooks', 'shield-pre-tool.cjs')
    const original = readFileSync(hookPath, 'utf-8')
    writeFileSync(hookPath, original.replace(output.policyHash, 'TAMPERED0000'), 'utf-8')

    const result = compiler.verify(dir)
    expect(result.valid).toBe(false)
    expect(result.mismatches.length).toBeGreaterThan(0)
  })

  it('verify passes for unmodified hook', () => {
    const dir = makeDir('shield-e2e-verify-')
    mkdirSync(join(dir, '.scale'), { recursive: true })

    const compiler = new PolicyCompiler()
    compiler.compile(dir)

    const result = compiler.verify(dir)
    expect(result.valid).toBe(true)
    expect(result.mismatches).toEqual([])
  })

  it('patches settings idempotently without duplicate shield hook registrations', () => {
    const dir = makeDir('shield-e2e-settings-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    mkdirSync(join(dir, '.claude'), { recursive: true })
    // 混入旧版平铺 shield 条目 ×2：应升级为官方嵌套形态且去重为 1
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({
      hooks: {
        PreToolUse: [
          { matcher: 'Write|Edit', command: 'bash scripts/hooks/check-tdd.sh', timeout: 3000 },
          { type: 'command', command: 'node .claude/hooks/shield-pre-tool.cjs', timeout: 5000 },
          { type: 'command', command: 'node .claude/hooks/shield-pre-tool.cjs', timeout: 5000 },
        ],
      },
    }, null, 2), 'utf-8')

    const compiler = new PolicyCompiler()
    const output = compiler.compile(dir)
    compiler.writeSettingsPatches(output)
    compiler.writeSettingsPatches(output)

    const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf-8'))
    const preToolHooks = settings.hooks.PreToolUse as Array<Record<string, unknown>>
    const referencesShield = (hook: Record<string, unknown>) =>
      String(hook.command ?? '').includes('shield-pre-tool')
      || (Array.isArray(hook.hooks) && hook.hooks.some((nested: Record<string, unknown>) =>
        String(nested.command ?? '').includes('shield-pre-tool')))
    const shieldHooks = preToolHooks.filter(referencesShield)
    // 去重后仅一条，且为官方嵌套 schema（#34）
    expect(shieldHooks).toHaveLength(1)
    expect(Array.isArray(shieldHooks[0].hooks)).toBe(true)
    expect(shieldHooks[0].hooks[0].command).toContain('shield-pre-tool.cjs')
    expect(shieldHooks[0].hooks[0].timeout).toBe(5000)
    // 用户自定义 hook 原样保留
    expect(preToolHooks.some(hook => hook.command === 'bash scripts/hooks/check-tdd.sh')).toBe(true)
  })

  it('upgrades legacy flat Stop hook entries to the nested schema (#34)', () => {
    const dir = makeDir('shield-e2e-stop-upgrade-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    mkdirSync(join(dir, '.claude'), { recursive: true })
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({
      hooks: {
        Stop: [
          { type: 'command', command: 'node .claude/hooks/shield-require-clean-worktree.cjs', timeout: 10000 },
          { matcher: '', command: 'notify-send done', timeout: 2000 },
        ],
      },
    }, null, 2), 'utf-8')

    const compiler = new PolicyCompiler()
    compiler.writeSettingsPatches(compiler.compile(dir))
    compiler.writeSettingsPatches(compiler.compile(dir))

    const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf-8'))
    const stopHooks = settings.hooks.Stop as Array<Record<string, unknown>>
    // 旧平铺 shield Stop 条目升级为嵌套且不重复注册
    const shieldStops = stopHooks.filter(hook =>
      String(hook.command ?? '').includes('shield-require-clean-worktree')
      || (Array.isArray(hook.hooks) && hook.hooks.some((nested: Record<string, unknown>) =>
        String(nested.command ?? '').includes('shield-require-clean-worktree'))))
    expect(shieldStops).toHaveLength(1)
    expect(Array.isArray(shieldStops[0].hooks)).toBe(true)
    expect(shieldStops[0].hooks[0].timeout).toBe(10000)
    // 用户自定义 Stop hook 原样保留
    expect(stopHooks.some(hook => hook.command === 'notify-send done')).toBe(true)
  })

  it('recognizes no-patch flag variants from CLI args', () => {
    expect(shouldPatchShieldSettings({})).toBe(true)
    expect(shouldPatchShieldSettings({ 'no-patch': true })).toBe(false)
    expect(shouldPatchShieldSettings({ noPatch: true })).toBe(false)
    expect(shouldPatchShieldSettings({ noPatch: 'true' })).toBe(false)
    expect(shouldPatchShieldSettings({ patch: false })).toBe(false)
    expect(shouldPatchShieldSettings({ patch: 'false' })).toBe(false)
    expect(shouldPatchShieldSettings({ 'no-patch': false, noPatch: true })).toBe(false)
  })

  it('compiles custom policy.yaml with extra rules', () => {
    const dir = makeDir('shield-e2e-custom-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    writeFileSync(join(dir, '.scale', 'policy.yaml'), `version: 1
rules:
  - id: custom-block-wget
    description: Block wget
    hookType: PreToolUse
    matcher: Bash
    action: block
    conditions:
      - type: dangerous_command
        message: wget is not allowed
settings:
  blockMode: strict
`)

    const compiler = new PolicyCompiler()
    const output = compiler.compile(dir)

    expect(output.hooks.length).toBeGreaterThan(0)
    // The combined hook should include the custom rule's condition
    const combinedPath = join(dir, '.claude', 'hooks', 'shield-pre-tool.cjs')
    const content = readFileSync(combinedPath, 'utf-8')
    expect(content).toContain('strict')
  })
})

describe('Shield Stop hook — dirty worktree', () => {
  function makeGitRepo(prefix: string): string {
    const dir = makeDir(prefix)
    mkdirSync(join(dir, '.scale'), { recursive: true })
    const git = (args: string[]) => spawnSync(gitBin, args, { cwd: dir, encoding: 'utf-8', windowsHide: true })
    git(['init', '-q'])
    git(['config', 'user.email', 'test@example.com'])
    git(['config', 'user.name', 'Test'])
    writeFileSync(join(dir, 'README.md'), '# repo\n', 'utf-8')
    git(['add', 'README.md'])
    git(['commit', '-qm', 'chore: init'])
    return dir
  }

  /** Commit the compiled .scale/.claude baseline so only the change under test stays dirty. */
  function commitBaseline(dir: string): void {
    spawnSync(gitBin, ['add', '-A'], { cwd: dir, encoding: 'utf-8', windowsHide: true })
    spawnSync(gitBin, ['commit', '-qm', 'chore: baseline'], { cwd: dir, encoding: 'utf-8', windowsHide: true })
  }

  function runStopHook(projectDir: string, cwd = projectDir) {
    const hookPath = join(projectDir, '.claude', 'hooks', 'shield-require-clean-worktree.cjs')
    return runHookScript(hookPath, { tool_name: 'Stop', cwd })
  }

  it('registers the Stop hook in settings while keeping PreToolUse intact', () => {
    const dir = makeGitRepo('shield-stop-register-')
    mkdirSync(join(dir, '.claude'), { recursive: true })
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks: {} }, null, 2), 'utf-8')
    const compiler = new PolicyCompiler()
    compiler.writeSettingsPatches(compiler.compile(dir))

    const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf-8'))
    // #34：官方嵌套 schema { matcher, hooks: [{ type, command }] }
    expect(Array.isArray(settings.hooks.PreToolUse)).toBe(true)
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain('shield-pre-tool.cjs')
    expect(Array.isArray(settings.hooks.Stop)).toBe(true)
    expect(settings.hooks.Stop[0].hooks[0].command).toContain('shield-require-clean-worktree.cjs')

    // Idempotent: compiling again must not duplicate the Stop entries.
    compiler.writeSettingsPatches(compiler.compile(dir))
    const again = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf-8'))
    expect(again.hooks.Stop).toHaveLength(1)
  })

  it('warns on a dirty worktree without failing the session (warn mode)', () => {
    const dir = makeGitRepo('shield-stop-dirty-')
    new PolicyCompiler().compile(dir)
    commitBaseline(dir)
    writeFileSync(join(dir, 'README.md'), '# changed\n', 'utf-8')

    const result = runStopHook(dir)
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('[SCALE SHIELD WARN]')
    expect(result.stderr).toContain('Uncommitted changes detected')
    expect(result.stderr).toContain('README.md')
    expect(result.stderr).not.toContain('[SCALE SHIELD BLOCKED]')
  })

  it('stays silent once the worktree is committed', () => {
    const dir = makeGitRepo('shield-stop-clean-')
    new PolicyCompiler().compile(dir)
    writeFileSync(join(dir, 'README.md'), '# changed\n', 'utf-8')
    commitBaseline(dir)

    const result = runStopHook(dir)
    expect(result.exitCode).toBe(0)
    expect(result.stderr.trim()).toBe('')
  })

  it('ignores allowlisted tool artifacts so they never block session end', () => {
    const dir = makeGitRepo('shield-stop-allow-')
    new PolicyCompiler().compile(dir)
    commitBaseline(dir)
    mkdirSync(join(dir, 'output'), { recursive: true })
    writeFileSync(join(dir, 'output', 'report.json'), '{}\n', 'utf-8')
    mkdirSync(join(dir, '.workbuddy'), { recursive: true })
    writeFileSync(join(dir, '.workbuddy', 'state.json'), '{}\n', 'utf-8')

    const result = runStopHook(dir)
    expect(result.exitCode).toBe(0)
    expect(result.stderr.trim()).toBe('')
  })

  it('reports staged-but-uncommitted changes as dirty', () => {
    const dir = makeGitRepo('shield-stop-staged-')
    new PolicyCompiler().compile(dir)
    commitBaseline(dir)
    writeFileSync(join(dir, 'README.md'), '# staged change\n', 'utf-8')
    spawnSync(gitBin, ['add', 'README.md'], { cwd: dir, encoding: 'utf-8', windowsHide: true })

    const result = runStopHook(dir)
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('Uncommitted changes detected')
  })

  it('fails open outside a git repository', () => {
    const dir = makeDir('shield-stop-nogit-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    new PolicyCompiler().compile(dir)

    const result = runStopHook(dir)
    expect(result.exitCode).toBe(0)
    expect(result.stderr).not.toContain('Uncommitted changes detected')
  })

  it('embeds Windows env-aware git candidates in Stop hook and respects GIT_BIN override', () => {
    const dir = makeGitRepo('shield-stop-git-env-')
    new PolicyCompiler().compile(dir)
    commitBaseline(dir)
    writeFileSync(join(dir, 'README.md'), '# dirty via GIT_BIN\n', 'utf-8')

    const stopHookPath = join(dir, '.claude', 'hooks', 'shield-require-clean-worktree.cjs')
    const script = readFileSync(stopHookPath, 'utf-8')
    expect(script).toContain('ProgramFiles')
    expect(script).toContain('LOCALAPPDATA')
    expect(script).toContain('GIT_BIN')
    expect(script).not.toContain("'--version'")

    const prevGitBin = process.env.GIT_BIN
    process.env.GIT_BIN = gitBin
    try {
      expect(resolveGitBinary()).toBeTruthy()
    } finally {
      if (prevGitBin === undefined) {
        delete process.env.GIT_BIN
      } else {
        process.env.GIT_BIN = prevGitBin
      }
    }

    const result = runHookScript(stopHookPath, { tool_name: 'Stop', cwd: dir }, { GIT_BIN: gitBin })
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('Uncommitted changes detected')
  })
})
