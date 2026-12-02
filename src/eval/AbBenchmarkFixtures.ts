// SCALE Engine — A/B Benchmark 代表性测试夹具发现、隔离工作区与基线健康检查

import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const BENCHMARK_FIXTURE_IDS = [
  'node-ts-service',
  'python-service',
  'fullstack-monorepo',
] as const

export type BenchmarkFixtureId = typeof BENCHMARK_FIXTURE_IDS[number]
export type BenchmarkRuntimeKind = 'node' | 'python'

export interface BenchmarkTaskSpec {
  id: string
  title: string
  category: string
  prompt: string
  targetFiles: string[]
  defectTrap: string
  verifyCommand: string
}

export interface BenchmarkFixtureManifest {
  schemaVersion: 1
  id: BenchmarkFixtureId
  title: string
  runtime: BenchmarkRuntimeKind
  verifyCommand: string
  fallbackVerifyCommand?: string
  rootDir: string
  verificationConfigPath: string
  tasks: BenchmarkTaskSpec[]
}

export interface FixtureRuntimeCheck {
  runtime: BenchmarkRuntimeKind
  available: boolean
  executable: string | null
  version: string | null
  pytestAvailable?: boolean
  reason?: string
}

export interface FixtureHealthResult {
  fixtureId: BenchmarkFixtureId
  runtimeAvailable: boolean
  executed: boolean
  passed: boolean
  exitCode: number | null
  durationMs: number
  command: string
  outputSummary: string
}

function validateTaskSpec(task: unknown, fixtureId: string, index: number): BenchmarkTaskSpec {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    throw new Error(`Invalid task[${index}] in benchmark fixture ${fixtureId}`)
  }
  const t = task as Record<string, unknown>
  if (typeof t.id !== 'string' || !t.id.trim()
    || typeof t.title !== 'string' || !t.title.trim()
    || typeof t.prompt !== 'string' || !t.prompt.trim()
    || typeof t.verifyCommand !== 'string' || !t.verifyCommand.trim()
    || !Array.isArray(t.targetFiles) || t.targetFiles.length === 0) {
    throw new Error(`Benchmark task[${index}] in ${fixtureId} is missing required fields`)
  }
  return {
    id: t.id.trim(),
    title: t.title.trim(),
    category: typeof t.category === 'string' && t.category.trim() ? t.category.trim() : 'bugfix',
    prompt: t.prompt.trim(),
    targetFiles: t.targetFiles.map(file => String(file)),
    defectTrap: typeof t.defectTrap === 'string' ? t.defectTrap.trim() : '',
    verifyCommand: t.verifyCommand.trim(),
  }
}

/** 加载仓库 `evals/benchmarks/` 下全部代表性基准测试夹具并校验其清单与验证配置。 */
export function loadBenchmarkFixtures(repoRoot = process.cwd()): BenchmarkFixtureManifest[] {
  const root = resolve(repoRoot, 'evals', 'benchmarks')
  return BENCHMARK_FIXTURE_IDS.map(fixtureId => {
    const fixtureDir = join(root, fixtureId)
    const manifestPath = join(fixtureDir, 'benchmark-manifest.json')
    const verificationConfigPath = join(fixtureDir, '.scale', 'verification.json')
    if (!existsSync(manifestPath)) {
      throw new Error(`Benchmark fixture manifest not found: ${manifestPath}`)
    }
    if (!existsSync(verificationConfigPath)) {
      throw new Error(`Benchmark fixture .scale/verification.json not found: ${verificationConfigPath}`)
    }
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
    if (raw.schemaVersion !== 1 || raw.id !== fixtureId) {
      throw new Error(`Invalid benchmark manifest metadata in ${manifestPath}`)
    }
    const runtime = raw.runtime === 'python' ? 'python' : 'node'
    const verifyCommand = typeof raw.verifyCommand === 'string' ? raw.verifyCommand.trim() : ''
    if (!verifyCommand) throw new Error(`Missing verifyCommand in ${manifestPath}`)
    if (!Array.isArray(raw.tasks) || raw.tasks.length === 0) {
      throw new Error(`Benchmark fixture ${fixtureId} must define at least one task`)
    }
    return {
      schemaVersion: 1,
      id: fixtureId,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fixtureId,
      runtime,
      verifyCommand,
      ...(typeof raw.fallbackVerifyCommand === 'string' && raw.fallbackVerifyCommand.trim()
        ? { fallbackVerifyCommand: raw.fallbackVerifyCommand.trim() }
        : {}),
      rootDir: fixtureDir,
      verificationConfigPath,
      tasks: raw.tasks.map((task, index) => validateTaskSpec(task, fixtureId, index)),
    }
  })
}

function probePythonExecutable(): FixtureRuntimeCheck {
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']
  for (const cmd of candidates) {
    try {
      const args = cmd === 'py' ? ['-3', '--version'] : ['--version']
      const version = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim()
      let pytestAvailable = false
      try {
        const pytestArgs = cmd === 'py' ? ['-3', '-m', 'pytest', '--version'] : ['-m', 'pytest', '--version']
        execFileSync(cmd, pytestArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        pytestAvailable = true
      } catch {
        pytestAvailable = false
      }
      return { runtime: 'python', available: true, executable: cmd, version, pytestAvailable }
    } catch {
      // try next candidate
    }
  }
  return {
    runtime: 'python',
    available: false,
    executable: null,
    version: null,
    pytestAvailable: false,
    reason: 'Python executable not found in PATH',
  }
}

/** 诚实探测指定夹具所需运行时是否可用，不伪造环境可用性。 */
export function checkFixtureRuntimeAvailability(fixture: BenchmarkFixtureManifest): FixtureRuntimeCheck {
  if (fixture.runtime === 'node') {
    return {
      runtime: 'node',
      available: true,
      executable: process.execPath,
      version: process.version,
    }
  }
  return probePythonExecutable()
}

/** 将夹具深拷贝至独立临时工作区，确保试验与健康检查绝不污染仓库源码。 */
export function stageIsolatedFixtureWorkspace(fixture: BenchmarkFixtureManifest): {
  workspaceDir: string
  cleanup: () => void
} {
  const workspaceDir = mkdtempSync(join(tmpdir(), `scale-ab-${fixture.id}-`))
  cpSync(fixture.rootDir, workspaceDir, { recursive: true })
  return {
    workspaceDir,
    cleanup: () => {
      if (existsSync(workspaceDir)) rmSync(workspaceDir, { recursive: true, force: true })
    },
  }
}

function splitCommandArgs(command: string): string[] {
  return command.trim().split(/\s+/).filter(Boolean)
}

/** 在隔离临时目录内实际运行夹具基线测试，验证夹具可独立通过且不改仓库原文件。 */
export function verifyBenchmarkFixtureHealth(
  fixture: BenchmarkFixtureManifest,
  timeoutMs = 30_000,
): FixtureHealthResult {
  const runtime = checkFixtureRuntimeAvailability(fixture)
  if (!runtime.available || !runtime.executable) {
    return {
      fixtureId: fixture.id,
      runtimeAvailable: false,
      executed: false,
      passed: false,
      exitCode: null,
      durationMs: 0,
      command: fixture.verifyCommand,
      outputSummary: runtime.reason ?? `Runtime ${fixture.runtime} unavailable on this host`,
    }
  }

  const chosenCommand = fixture.runtime === 'python' && !runtime.pytestAvailable && fixture.fallbackVerifyCommand
    ? fixture.fallbackVerifyCommand
    : fixture.verifyCommand

  const parts = splitCommandArgs(chosenCommand)
  const cmdBinary = fixture.runtime === 'node' && parts[0] === 'node'
    ? process.execPath
    : runtime.executable
  const cmdArgs = fixture.runtime === 'python' && runtime.executable === 'py'
    ? ['-3', ...parts.slice(1)]
    : parts.slice(1)

  const staged = stageIsolatedFixtureWorkspace(fixture)
  const startedAt = Date.now()
  try {
    const result = spawnSync(cmdBinary, cmdArgs, {
      cwd: staged.workspaceDir,
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
    })
    const durationMs = Date.now() - startedAt
    const exitCode = typeof result.status === 'number' ? result.status : 1
    const rawOutput = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()
    return {
      fixtureId: fixture.id,
      runtimeAvailable: true,
      executed: true,
      passed: exitCode === 0,
      exitCode,
      durationMs,
      command: chosenCommand,
      outputSummary: rawOutput.slice(0, 2000),
    }
  } finally {
    staged.cleanup()
  }
}
