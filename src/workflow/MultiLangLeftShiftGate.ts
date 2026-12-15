import type { DiffInput } from './ReviewAnalyzer.js'
import type { ReviewFinding } from './ReviewStore.js'

export type DiffRiskTier = 'T0' | 'T1' | 'T2'
export type RecommendedReviewStrategy =
  | 'skip-llm-review'
  | 'single-round-lightweight'
  | 'r1-plus-r2-delta'

export interface DiffRiskClassification {
  tier: DiffRiskTier
  recommendedReview: RecommendedReviewStrategy
  estimatedTokenSavingsPct: number
  reasons: string[]
  t2Triggers: string[]
  fileCount: number
  lineDelta: number
}

const T0_PATH_RE = /(?:^|\/)(?:docs?|__tests__|tests?|spec|assets?)\/|(?:\.(?:md|mdx|txt|css|scss|less|svg|png|jpe?g|webp|ico)|(?:^|\/)README(?:\.[a-z]+)?|\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt))$/i
const T2_PATH_RE = /(?:^|\/)(?:auth|rbac|acl|security|secrets?|credentials?|billing|payments?|ledger|migrations?|alembic|flyway|\.github\/workflows|k8s|helm|terraform|deploy)\b|dockerfile|docker-compose|\.sql$/i
const T2_CONCURRENCY_RE = /(?:lock|mutex|semaphore|queue|scheduler|reconcil|daemon|transaction)/i

export function classifyDiffRiskTier(
  changedFiles: string[],
  lineDelta = 0,
): DiffRiskClassification {
  const normalized = changedFiles
    .map(file => file.replace(/\\/g, '/').trim())
    .filter(Boolean)

  const reasons: string[] = []
  const t2Triggers: string[] = []

  for (const file of normalized) {
    if (T2_PATH_RE.test(file)) {
      t2Triggers.push(`high-risk-path:${file}`)
    } else if (T2_CONCURRENCY_RE.test(file)) {
      t2Triggers.push(`concurrency-or-state:${file}`)
    }
  }

  if (normalized.length >= 15) {
    t2Triggers.push(`large-file-count:${normalized.length}`)
  }
  if (lineDelta >= 500) {
    t2Triggers.push(`large-line-delta:${lineDelta}`)
  }

  if (t2Triggers.length > 0) {
    reasons.push(`T2 triggers detected: ${t2Triggers.slice(0, 5).join(', ')}`)
    return {
      tier: 'T2',
      recommendedReview: 'r1-plus-r2-delta',
      estimatedTokenSavingsPct: 60,
      reasons,
      t2Triggers,
      fileCount: normalized.length,
      lineDelta,
    }
  }

  const allT0 = normalized.length > 0 && normalized.every(file => T0_PATH_RE.test(file))
  if (allT0) {
    reasons.push('All changed files are docs, styles, static assets, or tests.')
    return {
      tier: 'T0',
      recommendedReview: 'skip-llm-review',
      estimatedTokenSavingsPct: 95,
      reasons,
      t2Triggers: [],
      fileCount: normalized.length,
      lineDelta,
    }
  }

  reasons.push('Standard scoped code changes without T2 security/migration/concurrency triggers.')
  return {
    tier: 'T1',
    recommendedReview: 'single-round-lightweight',
    estimatedTokenSavingsPct: 70,
    reasons,
    t2Triggers: [],
    fileCount: normalized.length,
    lineDelta,
  }
}

export type LeftShiftStack = 'go' | 'ts-js' | 'python' | 'rust' | 'java-kotlin' | 'sql' | 'ci-shell'

export interface LeftShiftRule {
  id: string
  stack: LeftShiftStack
  category: ReviewFinding['category']
  severity: ReviewFinding['severity']
  description: string
  pattern: RegExp
  skipTests?: boolean
}

const LEFT_SHIFT_RULES: LeftShiftRule[] = [
  // Go
  {
    id: 'go-ignored-critical-err',
    stack: 'go',
    category: 'logic',
    severity: 'HIGH',
    description: '[go] Critical error return value appears ignored via `_ = ...`.',
    pattern: /\b_\s*=\s*.*(?:Write|Close|Exec|Commit|Rollback|Unmarshal|Flush|Encode)\s*\(/,
    skipTests: true,
  },
  {
    id: 'go-sql-sprintf',
    stack: 'go',
    category: 'security',
    severity: 'CRITICAL',
    description: '[go] SQL string constructed via fmt.Sprintf; use parameterized queries.',
    pattern: /fmt\.Sprintf\s*\(\s*["'`][^"'`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b/i,
  },
  {
    id: 'go-http-client-no-timeout',
    stack: 'go',
    category: 'logic',
    severity: 'MEDIUM',
    description: '[go] http.Client{} instantiated without explicit Timeout.',
    pattern: /&?http\.Client\s*\{\s*\}/,
    skipTests: true,
  },
  // TypeScript / JavaScript
  {
    id: 'ts-type-escape',
    stack: 'ts-js',
    category: 'logic',
    severity: 'MEDIUM',
    description: '[ts-js] Type safety escape (`as any` or `@ts-ignore`) introduced.',
    pattern: /\bas\s+any\b|@ts-ignore\b/,
    skipTests: true,
  },
  {
    id: 'ts-unsafe-html',
    stack: 'ts-js',
    category: 'security',
    severity: 'HIGH',
    description: '[ts-js] Unsafe HTML injection sink (`dangerouslySetInnerHTML` / `.innerHTML =`).',
    pattern: /dangerouslySetInnerHTML|\.innerHTML\s*=/,
    skipTests: true,
  },
  {
    id: 'ts-empty-catch',
    stack: 'ts-js',
    category: 'logic',
    severity: 'HIGH',
    description: '[ts-js] Empty catch block swallows runtime errors silently.',
    pattern: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    skipTests: true,
  },
  // Python
  {
    id: 'py-bare-except',
    stack: 'python',
    category: 'logic',
    severity: 'HIGH',
    description: '[python] Bare `except:` or silent `except Exception: pass` hides failures.',
    pattern: /^\s*except\s*:\s*$|^\s*except\s+Exception(?:\s+as\s+\w+)?\s*:\s*pass\b/,
    skipTests: true,
  },
  {
    id: 'py-subprocess-shell',
    stack: 'python',
    category: 'security',
    severity: 'CRITICAL',
    description: '[python] subprocess invoked with `shell=True`; pass argv list instead.',
    pattern: /subprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True/,
  },
  {
    id: 'py-unsafe-yaml',
    stack: 'python',
    category: 'security',
    severity: 'HIGH',
    description: '[python] Unsafe yaml.load() call without SafeLoader.',
    pattern: /\byaml\.load\s*\((?![^)]*SafeLoader)/,
  },
  // Rust
  {
    id: 'rs-prod-unwrap',
    stack: 'rust',
    category: 'logic',
    severity: 'HIGH',
    description: '[rust] Production code uses `.unwrap()` or `.expect()`; handle Result/Option explicitly.',
    pattern: /\.(?:unwrap|expect)\s*\(/,
    skipTests: true,
  },
  {
    id: 'rs-todo-macro',
    stack: 'rust',
    category: 'logic',
    severity: 'MEDIUM',
    description: '[rust] Unimplemented panic macro (`todo!()` / `unimplemented!()`) left in code.',
    pattern: /\b(?:todo|unimplemented)!\s*\(/,
    skipTests: true,
  },
  // Java / Kotlin
  {
    id: 'jvm-empty-catch',
    stack: 'java-kotlin',
    category: 'logic',
    severity: 'HIGH',
    description: '[java-kotlin] Empty catch block swallows exception.',
    pattern: /catch\s*\([^)]+\)\s*\{\s*\}/,
    skipTests: true,
  },
  {
    id: 'jvm-thread-sleep',
    stack: 'java-kotlin',
    category: 'logic',
    severity: 'MEDIUM',
    description: '[java-kotlin] Thread.sleep() introduced in production code.',
    pattern: /\bThread\.sleep\s*\(/,
    skipTests: true,
  },
  {
    id: 'jvm-sql-concat',
    stack: 'java-kotlin',
    category: 'security',
    severity: 'CRITICAL',
    description: '[java-kotlin] Potential SQL string concatenation; use PreparedStatement parameters.',
    pattern: /["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*["']\s*\+/i,
  },
  // SQL / Migrations
  {
    id: 'sql-destructive-ddl',
    stack: 'sql',
    category: 'security',
    severity: 'CRITICAL',
    description: '[sql] Destructive DDL (`DROP TABLE`/`DROP COLUMN`/`TRUNCATE`) detected.',
    pattern: /\b(?:DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE\s+TABLE)\b/i,
  },
  // CI / GitOps / Shell
  {
    id: 'ci-privileged-container',
    stack: 'ci-shell',
    category: 'security',
    severity: 'CRITICAL',
    description: '[ci-shell] Privileged container (`privileged: true`) detected in manifest.',
    pattern: /\bprivileged\s*:\s*true\b/i,
  },
  {
    id: 'ci-mutable-latest-tag',
    stack: 'ci-shell',
    category: 'security',
    severity: 'HIGH',
    description: '[ci-shell] Mutable `:latest` container image tag used.',
    pattern: /\bimage\s*:\s*[^\s"']+:latest\b/i,
  },
]

function detectStackForPath(filePath: string): LeftShiftStack | null {
  const normalized = filePath.replace(/\\/g, '/')
  if (/\.go$/i.test(normalized)) return 'go'
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(normalized)) return 'ts-js'
  if (/\.py$/i.test(normalized)) return 'python'
  if (/\.rs$/i.test(normalized)) return 'rust'
  if (/\.(?:java|kt|kts)$/i.test(normalized)) return 'java-kotlin'
  if (/\.sql$/i.test(normalized)) return 'sql'
  if (/\.(?:sh|bash)$/i.test(normalized) || /(?:^|\/)(?:\.github\/workflows|k8s|helm)\/.*\.ya?ml$/i.test(normalized)) {
    return 'ci-shell'
  }
  return null
}

function isTestFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/')
  return /(?:^|\/)(?:tests?|__tests__|spec)\//i.test(normalized) ||
    /(?:_test\.go|\.test\.[jt]sx?|\.spec\.[jt]sx?|test_[^/]+\.py|_test\.py|Test\.java|Test\.kt)$/i.test(normalized)
}

function isCommentLine(line: string, stack: LeftShiftStack): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  if (stack === 'python' || stack === 'ci-shell') return trimmed.startsWith('#')
  if (stack === 'sql') return trimmed.startsWith('--') || trimmed.startsWith('/*')
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')
}

export function scanMultiLangLeftShiftDiffs(
  diffs: DiffInput[],
  options: { stacks?: LeftShiftStack[] } = {},
): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  const allowedStacks = options.stacks ? new Set(options.stacks) : null

  for (const diff of diffs) {
    const stack = detectStackForPath(diff.file)
    if (!stack) continue
    if (allowedStacks && !allowedStacks.has(stack)) continue

    const isTest = isTestFilePath(diff.file)
    const rawAddedLines = diff.text
      .split(/\r?\n/)
      .map((line, index) => ({ lineNumber: index + 1, raw: line }))
      .filter(entry => entry.raw.startsWith('+') && !entry.raw.startsWith('+++'))
      .map(entry => ({ lineNumber: entry.lineNumber, text: entry.raw.slice(1) }))
    const addedLines = rawAddedLines.filter(entry => !isCommentLine(entry.text, stack))

    if (rawAddedLines.length === 0) continue

    const rules = LEFT_SHIFT_RULES.filter(rule => rule.stack === stack && !(rule.skipTests && isTest))
    for (const rule of rules) {
      const hit = addedLines.find(entry => rule.pattern.test(entry.text))
      if (!hit) continue
      findings.push({
        category: rule.category,
        severity: rule.severity,
        description: rule.description,
        file: diff.file,
        evidence: `${rule.id} at diff line ${hit.lineNumber}: ${hit.text.trim().slice(0, 140)}`,
      })
    }

    // Shell script check: newly added shebang without `set -e` / `set -euo pipefail`
    if (/\.sh$/i.test(diff.file) && rawAddedLines.some(l => l.text.trimStart().startsWith('#!'))) {
      const hasFailFast = addedLines.some(l => /\bset\s+-[A-Za-z]*e/.test(l.text))
      if (!hasFailFast) {
        findings.push({
          category: 'logic',
          severity: 'MEDIUM',
          description: '[ci-shell] Shell script added without `set -e` / `set -euo pipefail` fail-fast guard.',
          file: diff.file,
          evidence: 'sh-missing-set-e',
        })
      }
    }
  }

  return findings
}
