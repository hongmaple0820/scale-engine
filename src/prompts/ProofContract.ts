import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface RepoFacts {
  projectName: string
  packageManager: 'npm' | 'pnpm' | 'yarn' | 'bun'
  stack: string[]
  scripts: Record<string, string>
  verifyCommands: string[]
}

export interface ProofContract {
  goal: string
  nonGoals: string[]
  domainAnchors: string[]
  verificationCommands: string[]
  baselineMetrics: string[]
  screenshotTargets: string[]
  redlines: string[]
}

export function collectRepoFacts(cwd: string = process.cwd()): RepoFacts {
  const pkgPath = join(cwd, 'package.json')
  let projectName = 'project'
  let scripts: Record<string, string> = {}
  const deps = new Set<string>()

  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as {
        name?: string
        scripts?: Record<string, string>
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      if (pkg.name) projectName = pkg.name
      if (pkg.scripts) scripts = pkg.scripts
      for (const name of Object.keys(pkg.dependencies ?? {})) deps.add(name)
      for (const name of Object.keys(pkg.devDependencies ?? {})) deps.add(name)
    } catch {
      // ignore malformed package.json
    }
  }

  const packageManager: RepoFacts['packageManager'] = existsSync(join(cwd, 'pnpm-lock.yaml')) && !existsSync(join(cwd, 'package-lock.json'))
    ? 'pnpm'
    : existsSync(join(cwd, 'yarn.lock'))
      ? 'yarn'
      : existsSync(join(cwd, 'bun.lockb'))
        ? 'bun'
        : 'npm'

  const stack: string[] = []
  if (deps.has('typescript') || existsSync(join(cwd, 'tsconfig.json'))) stack.push('TypeScript')
  if (deps.has('vue')) stack.push('Vue 3')
  if (deps.has('react')) stack.push('React')
  if (deps.has('hono')) stack.push('Hono')
  if (deps.has('better-sqlite3')) stack.push('SQLite')
  if (deps.has('vitest')) stack.push('Vitest')
  if (deps.has('playwright')) stack.push('Playwright')

  const runPrefix = packageManager === 'npm' ? 'npm run' : packageManager
  const candidateScripts = ['typecheck', 'lint', 'build', 'test:quick', 'test']
  const verifyCommands = candidateScripts
    .filter(name => Boolean(scripts[name]))
    .map(name => `${runPrefix} ${name}`)

  if (verifyCommands.length === 0 && existsSync(pkgPath)) {
    verifyCommands.push(`${runPrefix} test`)
  }

  return {
    projectName,
    packageManager,
    stack,
    scripts,
    verifyCommands,
  }
}

export function buildProofContract(options: {
  goal: string
  nonGoals?: string[]
  domainAnchors?: string[]
  verificationCommands?: string[]
  baselineMetrics?: string[]
  screenshotTargets?: string[]
  redlines?: string[]
  cwd?: string
  language?: 'zh' | 'en'
}): ProofContract {
  const facts = collectRepoFacts(options.cwd)
  const language = options.language ?? (/[\u3400-\u9fff]/u.test(options.goal) ? 'zh' : 'en')

  const verificationCommands = options.verificationCommands?.length
    ? options.verificationCommands
    : facts.verifyCommands.slice(0, 4)

  const defaultRedlines = language === 'zh'
    ? [
        '禁止未运行真实命令就声称通过。',
        '禁止用局部绕过/临时补丁掩盖根因。',
        '禁止泄露密钥、私有路径或覆盖未提交改动。',
      ]
    : [
        'Never claim verification passed without running real commands.',
        'Fix root causes instead of adding fragile local band-aid patches.',
        'Never leak secrets/private paths or overwrite unrelated uncommitted work.',
      ]

  const defaultNonGoals = language === 'zh'
    ? ['不扩展未确认的功能范围，不同步改写无关模块。']
    : ['Do not expand into unconfirmed feature scope or unrelated modules.']

  return {
    goal: options.goal.trim(),
    nonGoals: options.nonGoals?.length ? options.nonGoals : defaultNonGoals,
    domainAnchors: options.domainAnchors ?? [],
    verificationCommands,
    baselineMetrics: options.baselineMetrics ?? [],
    screenshotTargets: options.screenshotTargets ?? [],
    redlines: options.redlines?.length ? options.redlines : defaultRedlines,
  }
}

export function formatProofContractMarkdown(contract: ProofContract, language: 'zh' | 'en' = 'zh'): string {
  const lines: string[] = []
  if (language === 'zh') {
    lines.push('### 实证验收合约 (Proof Contract)')
    lines.push(`- 目标: ${contract.goal}`)
    lines.push(`- 非目标: ${contract.nonGoals.join('；')}`)
    if (contract.domainAnchors.length > 0) {
      lines.push(`- 关键术语锚点: ${contract.domainAnchors.join(', ')}`)
    }
    if (contract.verificationCommands.length > 0) {
      lines.push(`- 必跑命令: ${contract.verificationCommands.map(c => `\`${c}\``).join(' / ')}`)
    }
    if (contract.baselineMetrics.length > 0) {
      lines.push(`- 基线指标: ${contract.baselineMetrics.join('；')}`)
    }
    if (contract.screenshotTargets.length > 0) {
      lines.push(`- 截图目标: ${contract.screenshotTargets.join(', ')}`)
    }
    lines.push(`- 红线: ${contract.redlines.join(' ')}`)
  } else {
    lines.push('### Proof Contract')
    lines.push(`- Goal: ${contract.goal}`)
    lines.push(`- Non-goals: ${contract.nonGoals.join('; ')}`)
    if (contract.domainAnchors.length > 0) {
      lines.push(`- Domain anchors: ${contract.domainAnchors.join(', ')}`)
    }
    if (contract.verificationCommands.length > 0) {
      lines.push(`- Verification commands: ${contract.verificationCommands.map(c => `\`${c}\``).join(' / ')}`)
    }
    if (contract.baselineMetrics.length > 0) {
      lines.push(`- Baselines: ${contract.baselineMetrics.join('; ')}`)
    }
    if (contract.screenshotTargets.length > 0) {
      lines.push(`- Screenshots: ${contract.screenshotTargets.join(', ')}`)
    }
    lines.push(`- Redlines: ${contract.redlines.join(' ')}`)
  }
  return lines.join('\n')
}
