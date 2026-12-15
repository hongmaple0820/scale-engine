import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { runSafeCommand } from '../tools/SafeCommandRunner.js'

export type EnvValueEncoding = 'raw' | 'base64' | 'double_base64'

export interface EnvContractVar {
  name: string
  encoding?: EnvValueEncoding
  description?: string
}

export interface EnvContractSpec {
  required?: EnvContractVar[]
  optional?: EnvContractVar[]
}

export interface CleanRunEnvOptions {
  cwd?: string
  allowVars?: string[]
  extraStripPatterns?: RegExp[]
}

export interface CleanRunEnvResult {
  env: NodeJS.ProcessEnv
  strippedKeys: string[]
  addedKeys: string[]
}

export interface CleanRunCommandOptions extends CleanRunEnvOptions {
  timeoutMs?: number
  allowShell?: boolean
}

export interface CleanRunCommandResult {
  command: string
  cwd: string
  exitCode: number
  stdout: string
  stderr: string
  strippedKeys: string[]
  addedKeys: string[]
}

export interface EnvParityOptions {
  repoDir?: string
  contractPath: string
  runtimeEnvFile?: string
  runtimeEnv?: Record<string, string | undefined>
  scanSource?: boolean
  expectedMigration?: string
  runtimeMigration?: string
  expectedCommit?: string
  runtimeCommit?: string
}

export interface EncodingMismatch {
  name: string
  expected: EnvValueEncoding
  detected: EnvValueEncoding
  reason: string
}

export interface UndocumentedEnvRead {
  varName: string
  file: string
  line: number
}

export interface EnvMetadataGap {
  field: 'migrationHead' | 'gitCommit'
  expected: string
  actual: string
}

export interface EnvParityReport {
  generatedAt: string
  ok: boolean
  status: 'aligned' | 'gap'
  contractPath: string
  missingRequired: string[]
  encodingMismatches: EncodingMismatch[]
  undocumentedReads: UndocumentedEnvRead[]
  metadataGaps: EnvMetadataGap[]
  summary: string
}

const DEFAULT_STRIP_PATTERNS: RegExp[] = [
  /^PG[A-Z0-9_]*$/,
  /^DATABASE_URL$/,
  /^KUBECONFIG$/,
  /^KUBERNETES_/,
  /^AWS_/,
  /^AZURE_/,
  /^GCP_/,
  /^GOOGLE_APPLICATION_CREDENTIALS$/,
  /_(?:SECRET|TOKEN|DSN|API_KEY|PASSWORD|PRIVATE_KEY)$/,
]

const OS_ESSENTIAL_KEYS = new Set([
  'PATH', 'Path', 'PATHEXT', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'ComSpec',
  'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'NODE_ENV', 'LANG', 'LC_ALL', 'TERM',
])

const SOURCE_ENV_PATTERNS: RegExp[] = [
  /process\.env\.([A-Z][A-Z0-9_]{1,63})/g,
  /os\.Getenv\(\s*"([A-Z][A-Z0-9_]{1,63})"\s*\)/g,
  /os\.environ(?:\.get)?\(\s*["']([A-Z][A-Z0-9_]{1,63})["']/g,
  /os\.environ\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\]/g,
  /std::env::var\(\s*"([A-Z][A-Z0-9_]{1,63})"\s*\)/g,
  /System\.getenv\(\s*"([A-Z][A-Z0-9_]{1,63})"\s*\)/g,
]

const IGNORED_BUILTIN_ENV_VARS = new Set([
  'PATH', 'HOME', 'USER', 'SHELL', 'TERM', 'PWD', 'TMPDIR', 'TEMP', 'TMP',
  'NODE_ENV', 'PORT', 'HOST', 'CI', 'GOWORK',
])

export function buildCleanRunEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  options: CleanRunEnvOptions = {},
): CleanRunEnvResult {
  const allowSet = new Set((options.allowVars ?? []).map(v => v.trim()).filter(Boolean))
  const patterns = [...DEFAULT_STRIP_PATTERNS, ...(options.extraStripPatterns ?? [])]
  const env: NodeJS.ProcessEnv = {}
  const strippedKeys: string[] = []
  const addedKeys: string[] = []

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    if (!OS_ESSENTIAL_KEYS.has(key) && !allowSet.has(key) && patterns.some(re => re.test(key))) {
      strippedKeys.push(key)
      continue
    }
    env[key] = value
  }

  const cwd = options.cwd ? resolve(options.cwd) : process.cwd()
  if (existsSync(join(cwd, 'go.work')) && env.GOWORK === undefined) {
    env.GOWORK = 'off'
    addedKeys.push('GOWORK')
  }

  return {
    env,
    strippedKeys: strippedKeys.sort(),
    addedKeys,
  }
}

export async function runCleanIsolatedCommand(
  command: string,
  options: CleanRunCommandOptions = {},
): Promise<CleanRunCommandResult> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const { env, strippedKeys, addedKeys } = buildCleanRunEnv(process.env, {
    cwd,
    allowVars: options.allowVars,
    extraStripPatterns: options.extraStripPatterns,
  })
  const res = await runSafeCommand(command, {
    cwd,
    timeout: options.timeoutMs ?? 180_000,
    env,
    extendEnv: false,
    allowShell: options.allowShell,
  })

  return {
    command,
    cwd: cwd.replace(/\\/g, '/'),
    exitCode: res.exitCode,
    stdout: res.stdout,
    stderr: res.stderr,
    strippedKeys,
    addedKeys,
  }
}

function tryStrictBase64Decode(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    return null
  }
  try {
    const buf = Buffer.from(trimmed, 'base64')
    if (buf.length === 0) return null
    const reEncoded = buf.toString('base64')
    if (reEncoded !== trimmed) return null
    const decoded = buf.toString('utf8')
    // Ensure decoded bytes are mostly printable UTF-8 text (avoid false positives on short tokens)
    if (/[\x00-\x08\x0e-\x1f]/.test(decoded)) return null
    return decoded
  } catch {
    return null
  }
}

export function detectRedactedOrValueEncoding(rawValue: string): EnvValueEncoding {
  const trimmed = rawValue.trim()
  const metadataMatch = trimmed.match(/enc:(raw|base64|double_base64)\b/i)
  if (metadataMatch) {
    return metadataMatch[1].toLowerCase() as EnvValueEncoding
  }

  const firstDecoded = tryStrictBase64Decode(trimmed)
  if (!firstDecoded) return 'raw'
  const secondDecoded = tryStrictBase64Decode(firstDecoded)
  if (secondDecoded) return 'double_base64'
  return 'base64'
}

function parseRuntimeEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {}
  const raw = readFileSync(filePath, 'utf-8')
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    result[key] = val
  }
  return result
}

function collectSourceFiles(dir: string, out: string[], depth = 0): void {
  if (depth > 5 || out.length >= 500) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'target') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectSourceFiles(full, out, depth + 1)
    else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|go|py|rs|java|kt)$/i.test(entry.name)) {
      out.push(full)
    }
  }
}

function findUndocumentedEnvReads(
  repoDir: string,
  documentedVars: Set<string>,
): UndocumentedEnvRead[] {
  const files: string[] = []
  collectSourceFiles(repoDir, files)
  const reads: UndocumentedEnvRead[] = []
  const seen = new Set<string>()

  for (const file of files) {
    const rel = relative(repoDir, file).replace(/\\/g, '/')
    let text = ''
    try {
      text = readFileSync(file, 'utf-8').slice(0, 40_000)
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    lines.forEach((line, idx) => {
      for (const re of SOURCE_ENV_PATTERNS) {
        re.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = re.exec(line)) !== null) {
          const varName = match[1]
          if (documentedVars.has(varName) || IGNORED_BUILTIN_ENV_VARS.has(varName)) continue
          if (seen.has(varName)) continue
          seen.add(varName)
          reads.push({ varName, file: rel, line: idx + 1 })
        }
      }
    })
  }
  return reads
}

export function checkEnvParity(options: EnvParityOptions): EnvParityReport {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const contractAbs = resolve(repoDir, options.contractPath)
  const contract = JSON.parse(readFileSync(contractAbs, 'utf-8')) as EnvContractSpec

  const runtimeMap: Record<string, string | undefined> = options.runtimeEnvFile
    ? parseRuntimeEnvFile(resolve(repoDir, options.runtimeEnvFile))
    : (options.runtimeEnv ?? process.env)

  const requiredVars = contract.required ?? []
  const optionalVars = contract.optional ?? []
  const allContractVars = [...requiredVars, ...optionalVars]
  const documentedNames = new Set(allContractVars.map(v => v.name))

  const missingRequired: string[] = []
  const encodingMismatches: EncodingMismatch[] = []

  for (const spec of requiredVars) {
    const val = runtimeMap[spec.name]
    if (val === undefined || val === '') {
      missingRequired.push(spec.name)
    }
  }

  for (const spec of allContractVars) {
    if (!spec.encoding) continue
    const val = runtimeMap[spec.name]
    if (val === undefined || val === '') continue
    // Skip opaque redacted placeholders unless they carry explicit encoding tag
    if (/^<REDACTED>$/i.test(val.trim())) continue

    const detected = detectRedactedOrValueEncoding(val)
    if (detected !== spec.encoding) {
      encodingMismatches.push({
        name: spec.name,
        expected: spec.encoding,
        detected,
        reason: `Expected ${spec.encoding} encoding for ${spec.name}, detected ${detected}.`,
      })
    }
  }

  const undocumentedReads = options.scanSource
    ? findUndocumentedEnvReads(repoDir, documentedNames)
    : []

  const metadataGaps: EnvMetadataGap[] = []
  if (options.expectedMigration && options.runtimeMigration && options.expectedMigration !== options.runtimeMigration) {
    metadataGaps.push({
      field: 'migrationHead',
      expected: options.expectedMigration,
      actual: options.runtimeMigration,
    })
  }
  if (options.expectedCommit && options.runtimeCommit && options.expectedCommit !== options.runtimeCommit) {
    metadataGaps.push({
      field: 'gitCommit',
      expected: options.expectedCommit,
      actual: options.runtimeCommit,
    })
  }

  const ok = missingRequired.length === 0 &&
    encodingMismatches.length === 0 &&
    undocumentedReads.length === 0 &&
    metadataGaps.length === 0

  return {
    generatedAt: new Date().toISOString(),
    ok,
    status: ok ? 'aligned' : 'gap',
    contractPath: contractAbs.replace(/\\/g, '/'),
    missingRequired,
    encodingMismatches,
    undocumentedReads,
    metadataGaps,
    summary: ok
      ? 'Local and runtime environment contract aligned.'
      : `Environment gap detected: missing=${missingRequired.length}, encoding=${encodingMismatches.length}, undocumented=${undocumentedReads.length}, metadata=${metadataGaps.length}.`,
  }
}
