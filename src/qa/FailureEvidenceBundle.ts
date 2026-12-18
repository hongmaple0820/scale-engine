import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

export type FailureEvidencePlatform = 'browser' | 'win32' | 'darwin' | 'linux'

export interface FailureEvidenceViewport {
  width: number
  height: number
  deviceScaleFactor?: number
}

export interface FailureConsoleEntry {
  level: 'error' | 'warn' | 'warning' | 'info' | 'log'
  text: string
  timestamp?: string
  url?: string
}

export interface FailureNetworkEntry {
  url: string
  method?: string
  status?: number
  durationMs?: number
  error?: string
}

export interface ContextCacheHygiene {
  screenshotCount: number
  estimatedImageTokens: number
  delegateToSubagentRecommended: boolean
  reason: string
}

export interface FailureEvidenceArtifacts {
  console: string
  network: string
  summary: string
  dom?: string
  a11yTree?: string
}

export interface FailureEvidenceInput {
  target: string
  failedStep: string
  error: string
  platform?: FailureEvidencePlatform
  viewport?: FailureEvidenceViewport
  timestamp?: string
  consoleEntries?: FailureConsoleEntry[]
  networkEntries?: FailureNetworkEntry[]
  screenshots?: string[]
  screenshotCount?: number
  estimatedImageTokens?: number
  sessionTokens?: number
  domHtml?: string
  a11yTree?: Record<string, unknown> | unknown[]
  notes?: string
}

export interface FailureEvidenceManifest {
  schemaVersion: '1.0.0'
  createdAt: string
  platform: FailureEvidencePlatform
  target: string
  failedStep: string
  error: string
  viewport: FailureEvidenceViewport
  screenshots: string[]
  artifacts: FailureEvidenceArtifacts
  contextCacheHygiene: ContextCacheHygiene
}

export interface FailureEvidenceBundleResult {
  bundleDir: string
  manifestPath: string
  manifest: FailureEvidenceManifest
  writtenFiles: string[]
}

export interface LeakedSecretFinding {
  file: string
  kind: string
}

export interface FailureEvidenceValidationResult {
  ok: boolean
  bundleDir: string
  schemaVersion?: string
  errors: string[]
  warnings: string[]
  checkedFiles: string[]
  leakedSecrets: LeakedSecretFinding[]
}

const VALID_PLATFORMS = new Set<FailureEvidencePlatform>(['browser', 'win32', 'darwin', 'linux'])
const TOKENS_PER_SCREENSHOT = 1600
const SESSION_TOKEN_DELEGATION_THRESHOLD = 150_000
const SCREENSHOT_DELEGATION_THRESHOLD = 3

interface SecretPatternRule {
  kind: string
  pattern: RegExp
  replace: (input: string) => string
}

const SECRET_RULES: readonly SecretPatternRule[] = [
  {
    kind: 'bearer-token',
    pattern: /\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{6,}/gi,
    replace: (input: string) =>
      input.replace(/\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]'),
  },
  {
    kind: 'sk-key',
    pattern: /\bsk-(?!\[REDACTED\])[A-Za-z0-9_-]{8,}/g,
    replace: (input: string) => input.replace(/\bsk-(?!\[REDACTED\])[A-Za-z0-9_-]{8,}/g, '[REDACTED]'),
  },
  {
    kind: 'github-pat',
    pattern: /\bghp_(?!\[REDACTED\])[A-Za-z0-9_]{8,}/g,
    replace: (input: string) => input.replace(/\bghp_(?!\[REDACTED\])[A-Za-z0-9_]{8,}/g, '[REDACTED]'),
  },
  {
    kind: 'password-param',
    pattern: /\bpassword\s*=\s*(?!\[REDACTED\])[^\s&"';,}]+/gi,
    replace: (input: string) =>
      input.replace(/\b(password)\s*=\s*(?!\[REDACTED\])[^\s&"';,}]+/gi, '$1=[REDACTED]'),
  },
  {
    kind: 'api-key-param',
    pattern: /\bapi_key\s*=\s*(?!\[REDACTED\])[^\s&"';,}]+/gi,
    replace: (input: string) =>
      input.replace(/\b(api_key)\s*=\s*(?!\[REDACTED\])[^\s&"';,}]+/gi, '$1=[REDACTED]'),
  },
]

export function redactEvidenceSecrets(text: string): string {
  let out = text
  for (const rule of SECRET_RULES) {
    out = rule.replace(out)
  }
  return out
}

function detectLeakedSecrets(text: string): string[] {
  const kinds: string[] = []
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0
    if (rule.pattern.test(text)) {
      kinds.push(rule.kind)
    }
    rule.pattern.lastIndex = 0
  }
  return kinds
}

function redactConsoleEntries(entries: FailureConsoleEntry[]): FailureConsoleEntry[] {
  return entries.map(entry => ({
    ...entry,
    text: redactEvidenceSecrets(entry.text),
    ...(entry.url !== undefined ? { url: redactEvidenceSecrets(entry.url) } : {}),
  }))
}

function redactNetworkEntries(entries: FailureNetworkEntry[]): FailureNetworkEntry[] {
  return entries.map(entry => ({
    ...entry,
    url: redactEvidenceSecrets(entry.url),
    ...(entry.error !== undefined ? { error: redactEvidenceSecrets(entry.error) } : {}),
  }))
}

function computeContextCacheHygiene(input: FailureEvidenceInput): ContextCacheHygiene {
  const screenshotCount = Math.max(
    0,
    input.screenshotCount ?? input.screenshots?.length ?? 0,
  )
  const estimatedImageTokens = Math.max(
    0,
    input.estimatedImageTokens ?? screenshotCount * TOKENS_PER_SCREENSHOT,
  )
  const sessionTokens = input.sessionTokens ?? 0
  const byScreenshots = screenshotCount >= SCREENSHOT_DELEGATION_THRESHOLD
  const byTokens = sessionTokens > SESSION_TOKEN_DELEGATION_THRESHOLD
  const delegateToSubagentRecommended = byScreenshots || byTokens

  const reasons: string[] = []
  if (byScreenshots) {
    reasons.push(`screenshotCount (${screenshotCount}) >= ${SCREENSHOT_DELEGATION_THRESHOLD}`)
  }
  if (byTokens) {
    reasons.push(`sessionTokens (${sessionTokens}) > ${SESSION_TOKEN_DELEGATION_THRESHOLD}`)
  }

  return {
    screenshotCount,
    estimatedImageTokens,
    delegateToSubagentRecommended,
    reason: delegateToSubagentRecommended
      ? `Delegate screenshot/DOM inspection to a dedicated subagent: ${reasons.join(' and ')}.`
      : 'Context footprint within main-session budget.',
  }
}

export function createFailureEvidenceBundle(
  outputDir: string,
  input: FailureEvidenceInput,
): FailureEvidenceBundleResult {
  const bundleDir = resolve(outputDir)
  mkdirSync(bundleDir, { recursive: true })

  const platform: FailureEvidencePlatform =
    input.platform && VALID_PLATFORMS.has(input.platform) ? input.platform : 'browser'
  const createdAt = input.timestamp ?? new Date().toISOString()
  const viewport: FailureEvidenceViewport = input.viewport ?? {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
  }

  const redactedTarget = redactEvidenceSecrets(input.target)
  const redactedFailedStep = redactEvidenceSecrets(input.failedStep)
  const redactedError = redactEvidenceSecrets(input.error)
  const redactedScreenshots = (input.screenshots ?? []).map(redactEvidenceSecrets)
  const redactedConsole = redactConsoleEntries(input.consoleEntries ?? [])
  const redactedNetwork = redactNetworkEntries(input.networkEntries ?? [])
  const contextCacheHygiene = computeContextCacheHygiene(input)

  const artifacts: FailureEvidenceArtifacts = {
    console: 'console.json',
    network: 'network.json',
    summary: 'summary.md',
  }

  const writtenFiles: string[] = []

  const consolePath = join(bundleDir, artifacts.console)
  writeFileSync(consolePath, JSON.stringify(redactedConsole, null, 2), 'utf-8')
  writtenFiles.push(consolePath)

  const networkPath = join(bundleDir, artifacts.network)
  writeFileSync(networkPath, JSON.stringify(redactedNetwork, null, 2), 'utf-8')
  writtenFiles.push(networkPath)

  if (input.domHtml !== undefined) {
    artifacts.dom = 'dom.html'
    const domPath = join(bundleDir, artifacts.dom)
    writeFileSync(domPath, redactEvidenceSecrets(input.domHtml), 'utf-8')
    writtenFiles.push(domPath)
  }

  if (input.a11yTree !== undefined) {
    artifacts.a11yTree = 'a11y-tree.json'
    const a11yPath = join(bundleDir, artifacts.a11yTree)
    writeFileSync(a11yPath, redactEvidenceSecrets(JSON.stringify(input.a11yTree, null, 2)), 'utf-8')
    writtenFiles.push(a11yPath)
  }

  const summaryLines: string[] = [
    '# QA Failure Evidence Bundle',
    '',
    `- **Schema Version**: 1.0.0`,
    `- **Created At**: ${createdAt}`,
    `- **Platform**: ${platform}`,
    `- **Target**: ${redactedTarget}`,
    `- **Failed Step**: ${redactedFailedStep}`,
    `- **Viewport**: ${viewport.width}x${viewport.height}${viewport.deviceScaleFactor !== undefined ? ` (scale ${viewport.deviceScaleFactor})` : ''}`,
    `- **Error**: ${redactedError}`,
    `- **Console Entries**: ${redactedConsole.length}`,
    `- **Network Entries**: ${redactedNetwork.length}`,
    `- **Context Cache Hygiene**: screenshots=${contextCacheHygiene.screenshotCount}, estImageTokens=${contextCacheHygiene.estimatedImageTokens}, delegateToSubagent=${String(contextCacheHygiene.delegateToSubagentRecommended)} (${contextCacheHygiene.reason})`,
  ]
  if (input.notes) {
    summaryLines.push('', '## Notes', '', redactEvidenceSecrets(input.notes))
  }

  const summaryPath = join(bundleDir, artifacts.summary)
  writeFileSync(summaryPath, summaryLines.join('\n') + '\n', 'utf-8')
  writtenFiles.push(summaryPath)

  const manifest: FailureEvidenceManifest = {
    schemaVersion: '1.0.0',
    createdAt,
    platform,
    target: redactedTarget,
    failedStep: redactedFailedStep,
    error: redactedError,
    viewport,
    screenshots: redactedScreenshots,
    artifacts,
    contextCacheHygiene,
  }

  const manifestPath = join(bundleDir, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')
  writtenFiles.push(manifestPath)

  return {
    bundleDir,
    manifestPath,
    manifest,
    writtenFiles,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resolveContainedPath(bundleDir: string, artifactPath: string): string | null {
  if (isAbsolute(artifactPath)) return null
  const resolved = resolve(bundleDir, artifactPath)
  const rel = relative(bundleDir, resolved)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return resolved
}

export function validateFailureEvidenceBundle(bundleDirInput: string): FailureEvidenceValidationResult {
  const bundleDir = resolve(bundleDirInput)
  const errors: string[] = []
  const warnings: string[] = []
  const checkedFiles: string[] = []
  const leakedSecrets: LeakedSecretFinding[] = []

  const manifestPath = join(bundleDir, 'manifest.json')
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      bundleDir,
      errors: [`Missing manifest.json in ${bundleDir}`],
      warnings,
      checkedFiles,
      leakedSecrets,
    }
  }

  let manifestRaw = ''
  let parsed: unknown
  try {
    manifestRaw = readFileSync(manifestPath, 'utf-8')
    checkedFiles.push('manifest.json')
    parsed = JSON.parse(manifestRaw) as unknown
  } catch (err) {
    return {
      ok: false,
      bundleDir,
      errors: [`Invalid JSON in manifest.json: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
      checkedFiles,
      leakedSecrets,
    }
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      bundleDir,
      errors: ['manifest.json must be a JSON object.'],
      warnings,
      checkedFiles,
      leakedSecrets,
    }
  }

  const schemaVersion = typeof parsed.schemaVersion === 'string' ? parsed.schemaVersion : undefined
  if (schemaVersion !== '1.0.0') {
    errors.push(`Unsupported or missing schemaVersion: expected "1.0.0", got "${String(parsed.schemaVersion ?? '')}".`)
  }

  if (typeof parsed.target !== 'string' || parsed.target.trim().length === 0) {
    errors.push('manifest.target must be a non-empty string.')
  }

  if (typeof parsed.failedStep !== 'string' || parsed.failedStep.trim().length === 0) {
    errors.push('manifest.failedStep must be a non-empty string.')
  }

  if (typeof parsed.error !== 'string') {
    errors.push('manifest.error must be a string.')
  }

  if (typeof parsed.platform !== 'string' || !VALID_PLATFORMS.has(parsed.platform as FailureEvidencePlatform)) {
    errors.push('manifest.platform must be one of browser | win32 | darwin | linux.')
  }

  if (!isRecord(parsed.viewport)) {
    errors.push('manifest.viewport is required.')
  } else {
    const { width, height } = parsed.viewport
    if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
      errors.push('manifest.viewport.width must be a positive finite number.')
    }
    if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) {
      errors.push('manifest.viewport.height must be a positive finite number.')
    }
  }

  if (!isRecord(parsed.contextCacheHygiene)) {
    errors.push('manifest.contextCacheHygiene is required.')
  } else {
    if (typeof parsed.contextCacheHygiene.screenshotCount !== 'number') {
      errors.push('manifest.contextCacheHygiene.screenshotCount must be a number.')
    }
    if (typeof parsed.contextCacheHygiene.estimatedImageTokens !== 'number') {
      errors.push('manifest.contextCacheHygiene.estimatedImageTokens must be a number.')
    }
    if (typeof parsed.contextCacheHygiene.delegateToSubagentRecommended !== 'boolean') {
      errors.push('manifest.contextCacheHygiene.delegateToSubagentRecommended must be a boolean.')
    }
    if (typeof parsed.contextCacheHygiene.reason !== 'string') {
      errors.push('manifest.contextCacheHygiene.reason must be a string.')
    }
  }

  for (const kind of detectLeakedSecrets(manifestRaw)) {
    leakedSecrets.push({ file: 'manifest.json', kind })
    errors.push(`Potential leaked secret (${kind}) detected in manifest.json.`)
  }

  if (!isRecord(parsed.artifacts)) {
    errors.push('manifest.artifacts must be an object.')
  } else {
    for (const requiredKey of ['console', 'network', 'summary'] as const) {
      if (typeof parsed.artifacts[requiredKey] !== 'string' || parsed.artifacts[requiredKey].trim().length === 0) {
        errors.push(`manifest.artifacts.${requiredKey} must be declared.`)
      }
    }

    for (const [key, value] of Object.entries(parsed.artifacts)) {
      if (value === undefined) continue
      if (typeof value !== 'string' || value.trim().length === 0) {
        errors.push(`manifest.artifacts.${key} must be a non-empty relative path string.`)
        continue
      }
      const resolvedArtifact = resolveContainedPath(bundleDir, value)
      if (!resolvedArtifact) {
        errors.push(`manifest.artifacts.${key} ("${value}") escapes bundle directory.`)
        continue
      }
      if (!existsSync(resolvedArtifact)) {
        errors.push(`Declared artifact missing on disk: ${value} (for artifacts.${key}).`)
        continue
      }
      checkedFiles.push(value)

      if (/\.(?:json|md|txt|html)$/i.test(value)) {
        const fileText = readFileSync(resolvedArtifact, 'utf-8')
        for (const kind of detectLeakedSecrets(fileText)) {
          leakedSecrets.push({ file: value, kind })
          errors.push(`Potential leaked secret (${kind}) detected in ${value}.`)
        }
        if (value.endsWith('.json')) {
          try {
            JSON.parse(fileText)
          } catch (err) {
            errors.push(`Invalid JSON in artifact ${value}: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    bundleDir,
    schemaVersion,
    errors,
    warnings,
    checkedFiles,
    leakedSecrets,
  }
}
