#!/usr/bin/env node
// 本地一键打包、质检、多包发版、打 Tag、推送并创建 GitHub/Gitee Release 的幂等脚本

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '../..')
const PLUGIN_DIR = join(REPO_ROOT, 'packages', 'dsh-scale')
const COMPANION_PLUGINS = [
  { id: 'dsh-scale', dir: PLUGIN_DIR },
  { id: 'opencode-scale', dir: join(REPO_ROOT, 'packages', 'opencode-scale') },
  { id: 'magpie-scale', dir: join(REPO_ROOT, 'packages', 'magpie-scale') },
]
const IS_WIN = process.platform === 'win32'
const DEFAULT_REGISTRY = 'https://registry.npmjs.org'

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    planOnly: false,
    json: false,
    registry: DEFAULT_REGISTRY,
    targetBranch: 'master',
    mergeMaster: true,
    fullTests: false,
    skipTests: false,
    skipE2e: false,
    skipAudit: false,
    skipGithubRelease: false,
    skipGitee: false,
    skipPostSmoke: false,
    allowDirty: false,
    otp: '',
    proxy: '',
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const nextValue = () => {
      i += 1
      if (i >= argv.length || !argv[i]) {
        throw new Error(`参数 ${arg} 缺少取值`)
      }
      return argv[i]
    }

    if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--plan-only') opts.planOnly = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--registry') opts.registry = nextValue()
    else if (arg === '--target-branch') opts.targetBranch = nextValue()
    else if (arg === '--no-merge-master') opts.mergeMaster = false
    else if (arg === '--full-tests') opts.fullTests = true
    else if (arg === '--skip-tests') opts.skipTests = true
    else if (arg === '--skip-e2e') opts.skipE2e = true
    else if (arg === '--skip-audit') opts.skipAudit = true
    else if (arg === '--skip-github-release') opts.skipGithubRelease = true
    else if (arg === '--skip-gitee') opts.skipGitee = true
    else if (arg === '--skip-post-smoke') opts.skipPostSmoke = true
    else if (arg === '--allow-dirty') opts.allowDirty = true
    else if (arg === '--otp') opts.otp = nextValue()
    else if (arg.startsWith('--otp=')) opts.otp = arg.slice(6)
    else if (arg === '--proxy') opts.proxy = nextValue()
    else if (arg.startsWith('--proxy=')) opts.proxy = arg.slice(8)
    else if (arg === '--help' || arg === '-h') opts.help = true
    else throw new Error(`未知参数: ${arg}（使用 --help 查看用法）`)
  }

  if (opts.allowDirty && !opts.dryRun) {
    throw new Error('--allow-dirty 仅允许与 --dry-run 一起用于本地预演')
  }

  return opts
}

function printHelp() {
  process.stdout.write(`SCALE Engine 本地一键打包发版推送脚本

用法:
  powershell -NoProfile -ExecutionPolicy Bypass -File ${join(__dirname, 'local-release.ps1')} [选项]
  node ${join(__dirname, 'local-release.mjs')} [选项]
  npm run release:local -- [选项]

选项:
  --dry-run               预演发版计划与只读构建/质检，不登录、不改分支、不发版、不推送
  --plan-only             仅输出发版上下文、授权状态与计划清单，跳过耗时构建与烟测
  --json                  搭配 --plan-only 静默 Phase 文本日志，仅向 stdout 输出可直接 JSON.parse 的纯 JSON 计划
  --registry <url>        指定 npm registry，默认 ${DEFAULT_REGISTRY}
  --target-branch <name>  指定生产发布分支，默认 master
  --no-merge-master       留在当前分支构建打标，不自动合入 master
  --full-tests            发版门禁改跑全量 npm test（默认跑 npm run test:quick）
  --skip-tests            跳过 Vitest（适用于同 commit 刚刚跑完全量测试的场景）
  --skip-e2e              跳过 Playwright Dashboard E2E 门禁
  --skip-audit            跳过 npm audit --omit=dev
  --skip-github-release   跳过创建 GitHub Release
  --skip-gitee            跳过本次本地发版的 Gitee 分支/Tag 推送与单版本 Release 同步
  --skip-post-smoke       跳过发布后 npm Registry 实装回测
  --otp <code>            显式传入 npm 2FA 一次性验证码
  --proxy <url>           显式指定 HTTP/HTTPS 代理（未指定时在 Windows 自动继承系统代理）
  --allow-dirty           仅在 --dry-run 下允许存在未提交改动进行预演
  --help, -h              显示此帮助信息
`)
}

let quietTextLogs = false

export function shouldSilenceTextLogs(opts) {
  return Boolean(opts?.planOnly && opts?.json)
}

function logPhase(title) {
  if (quietTextLogs) return
  process.stdout.write(`\n=== ${title} ===\n`)
}

function logInfo(msg) {
  if (quietTextLogs) return
  process.stdout.write(`[local-release] ${msg}\n`)
}

function runCapture(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    encoding: 'utf8',
    shell: options.shell ?? false,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: (res.stdout ?? '').trim(),
    stderr: (res.stderr ?? '').trim(),
    error: res.error,
  }
}

function runInherit(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    shell: options.shell ?? false,
    stdio: 'inherit',
  })
  if (res.error) {
    throw new Error(`${cmd} ${args.join(' ')} 启动失败: ${res.error.message}`)
  }
  if ((res.status ?? 1) !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} 执行失败（exit=${res.status}）`)
  }
}

function runGit(args, options = {}) {
  const res = runCapture('git', args, { ...options, shell: false })
  if (res.error || res.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败: ${res.stderr || res.stdout || res.error?.message || ''}`)
  }
  return res.stdout
}

function runNpmInherit(args, cwd = REPO_ROOT, env = process.env) {
  if (IS_WIN) {
    runInherit('cmd.exe', ['/d', '/c', 'npm', ...args], { cwd, env, shell: false })
  } else {
    runInherit('npm', args, { cwd, env, shell: false })
  }
}

function runNpmCapture(args, cwd = REPO_ROOT, env = process.env) {
  if (IS_WIN) {
    return runCapture('cmd.exe', ['/d', '/c', 'npm', ...args], { cwd, env, shell: false })
  }
  return runCapture('npm', args, { cwd, env, shell: false })
}

function normalizeProxyUrl(rawVal, defaultScheme = 'http') {
  const val = String(rawVal || '').trim()
  if (!val) return ''
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(val)) return val
  return `${defaultScheme}://${val}`
}

function parseWindowsProxyServer(raw) {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return { http: '', https: '' }
  if (trimmed.includes('=')) {
    const map = {}
    for (const part of trimmed.split(';')) {
      const eq = part.indexOf('=')
      if (eq <= 0) continue
      const k = part.slice(0, eq).trim().toLowerCase()
      const v = part.slice(eq + 1).trim()
      if (k && v) map[k] = v
    }
    const http = normalizeProxyUrl(map.http || '', 'http')
    const https = normalizeProxyUrl(map.https || '', 'http')
    const socks = normalizeProxyUrl(map.socks || '', 'socks5')
    const fallback = https || http || socks
    return {
      http: http || fallback,
      https: https || fallback,
    }
  }
  const url = normalizeProxyUrl(trimmed, 'http')
  return { http: url, https: url }
}

function resolveNetworkEnv(baseEnv = process.env, explicitProxy = '', { quiet = false } = {}) {
  const cleanExplicit = String(explicitProxy || '').trim()
  if (cleanExplicit) {
    const parsed = parseWindowsProxyServer(cleanExplicit)
    const http = parsed.http || parsed.https
    const https = parsed.https || parsed.http
    if (http || https) {
      if (!quiet) logInfo(`使用显式代理: ${https || http}`)
      return { ...baseEnv, HTTP_PROXY: http, HTTPS_PROXY: https, http_proxy: http, https_proxy: https }
    }
    return baseEnv
  }

  if (baseEnv.HTTPS_PROXY || baseEnv.https_proxy || baseEnv.HTTP_PROXY || baseEnv.http_proxy) {
    return baseEnv
  }

  if (IS_WIN) {
    const reg = spawnSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', windowsHide: true },
    )
    if (reg.status === 0 && reg.stdout) {
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(reg.stdout)
      const serverMatch = /ProxyServer\s+REG_SZ\s+(.+)/i.exec(reg.stdout)
      if (enabled && serverMatch?.[1]) {
        const parsed = parseWindowsProxyServer(serverMatch[1])
        const http = parsed.http || parsed.https
        const https = parsed.https || parsed.http
        if (http || https) {
          if (!quiet) logInfo(`自动继承 Windows 系统代理: ${https || http}`)
          return { ...baseEnv, HTTP_PROXY: http, HTTPS_PROXY: https, http_proxy: http, https_proxy: https }
        }
      }
    }
  }

  return baseEnv
}

function sleep(ms) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, ms))
}

const TRANSIENT_NPM_NETWORK_PATTERNS = [
  /\bECONNRESET\b/i,
  /\bETIMEDOUT\b/i,
  /\bECONNREFUSED\b/i,
  /\bEAI_AGAIN\b/i,
  /\bENOTFOUND\b/i,
  /\bEPIPE\b/i,
  /socket hang up/i,
  /network timeout/i,
  /network request to .+ failed/i,
  /fetch failed/i,
  /client network socket disconnected/i,
  /\b(?:502|503|504)\b.*(?:bad gateway|service unavailable|gateway timeout)/i,
  /\bE50[234]\b/i,
]

function isTransientNpmNetworkError(errOrText) {
  const text = typeof errOrText === 'string'
    ? errOrText
    : [errOrText?.code, errOrText?.message, errOrText?.output, errOrText?.stderr].filter(Boolean).join('\n')
  if (!text) return false
  return TRANSIENT_NPM_NETWORK_PATTERNS.some(re => re.test(text))
}

function isAlreadyPublishedConflictError(errOrText) {
  const text = typeof errOrText === 'string'
    ? errOrText
    : [errOrText?.code, errOrText?.message, errOrText?.output, errOrText?.stderr].filter(Boolean).join('\n')
  return /cannot publish over the previously published versions|EPUBLISHCONFLICT/i.test(text)
}

function readNpmDebugLogTail(logsDir, maxChars = 16384) {
  try {
    const files = readdirSync(logsDir)
      .filter(f => f.endsWith('.log'))
      .sort()
      .reverse()
    if (!files.length) return ''
    const raw = readFileSync(join(logsDir, files[0]), 'utf8')
    return raw.length > maxChars ? raw.slice(-maxChars) : raw
  } catch {
    return ''
  }
}

function errorTextOf(errOrText) {
  return typeof errOrText === 'string'
    ? errOrText
    : [errOrText?.code, errOrText?.message, errOrText?.output, errOrText?.stderr].filter(Boolean).join('\n')
}

export function isWebAuthSessionExpiredError(errOrText) {
  const text = errorTextOf(errOrText)
  if (!text) return false
  const has404 = /\bE404\b|\b404\s+Not\s+Found\b/i.test(text)
  const hasDonePoll = /\/-\/v1\/done\b|\bauthId=/i.test(text)
  return has404 && hasDonePoll
}

export function isNpmPublishPermission404Error(errOrText) {
  const text = errorTextOf(errOrText)
  if (!text) return false
  const hasPut = /\bPUT\s+https?:\/\//i.test(text)
  const has404OrPerm = /\bE404\b|\b404\s+Not\s+Found\b|could not be found or you do not have permission/i.test(text)
  return hasPut && has404OrPerm
}

export function formatNpmPublishFailureHint(errOrText, { registry = DEFAULT_REGISTRY } = {}) {
  if (isWebAuthSessionExpiredError(errOrText)) {
    return [
      '诊断提示：浏览器 Web 2FA 轮询会话（/-/v1/done?authId=...）已超时或被取消。',
      `1) 推荐使用一次性验证码直接绕开浏览器轮询：追加 --otp <6位动态码> 重跑；`,
      `2) 或先刷新登录态：npm login --registry=${registry}，重跑后立即在浏览器完成确认。`,
    ].join('\n')
  }
  if (isNpmPublishPermission404Error(errOrText)) {
    return [
      '诊断提示：npm 对 PUT 发布请求返回 404，通常表示当前生效 Token 无该包写权限或已失效（而非包名不存在）。',
      `1) 若使用 Granular Access Token，确认已对目标包勾选 Read and write 权限；`,
      `2) 检查当前终端是否残留旧 NPM_TOKEN，并显式指定官方源重新登录：npm logout --registry=${registry} && npm login --registry=${registry}。`,
    ].join('\n')
  }
  return ''
}

function runNpmPublishInteractive(args, { cwd = REPO_ROOT, env = process.env } = {}) {
  const logsDir = mkdtempSync(join(tmpdir(), 'scale-npm-pub-'))
  let succeeded = false
  try {
    const publishEnv = {
      ...env,
      npm_config_logs_dir: logsDir,
      npm_config_logs_max: '5',
    }
    const res = IS_WIN
      ? spawnSync('cmd.exe', ['/d', '/c', 'npm', ...args], { cwd, env: publishEnv, stdio: 'inherit', shell: false })
      : spawnSync('npm', args, { cwd, env: publishEnv, stdio: 'inherit', shell: false })
    if ((res.status ?? 1) === 0) {
      succeeded = true
      return
    }
    const logText = readNpmDebugLogTail(logsDir)
    const errLines = logText
      .split(/\r?\n/)
      .filter(l => /\berror\b/i.test(l) || /ECONNRESET|ETIMEDOUT|EOTP|EPUBLISHCONFLICT|socket hang up/i.test(l))
      .slice(-8)
      .join('\n')
    const detail = errLines ? `\n${errLines}` : ''
    const err = new Error(`npm ${args.join(' ')} 执行失败（exit=${res.status ?? 1}）${detail}\n[debug-log retained] ${logsDir}`)
    err.exitCode = res.status ?? 1
    err.output = logText
    err.logDir = logsDir
    throw err
  } finally {
    if (succeeded) {
      rmSync(logsDir, { recursive: true, force: true })
    }
  }
}

async function publishPackageWithRetry({ name, version, cwd, registry, otpArgs, env, maxRetries = 3, retryDelayMs = 2500 }) {
  const publishArgs = ['publish', '--access', 'public', '--registry', registry, ...otpArgs]
  for (let retry = 0; retry <= maxRetries; retry += 1) {
    if (retry > 0) {
      if (queryPublishedVersion(name, version, registry, env)) {
        logInfo(`幂等校验命中：${name}@${version} 已在 ${registry} 上线，跳过第 ${retry}/${maxRetries} 次重试`)
        return
      }
      logInfo(`第 ${retry}/${maxRetries} 次重试发布 ${name}@${version}...`)
    }
    try {
      runNpmPublishInteractive(publishArgs, { cwd, env })
      return
    } catch (err) {
      if (isAlreadyPublishedConflictError(err) || queryPublishedVersion(name, version, registry, env)) {
        logInfo(`幂等校验命中：${name}@${version} 已在 ${registry} 上线（无需重试）`)
        return
      }
      if (isTransientNpmNetworkError(err) && retry < maxRetries) {
        const waitMs = retryDelayMs * (retry + 1)
        logInfo(`npm publish 遇到瞬时网络错误（${(waitMs / 1000).toFixed(1)}s 后重试）: ${err instanceof Error ? err.message : String(err)}`)
        await sleep(waitMs)
        continue
      }
      const hint = formatNpmPublishFailureHint(err, { registry })
      if (hint && err instanceof Error) {
        err.message = `${err.message}\n${hint}`
      }
      throw err
    }
  }
}

function extractChangelogNotes(changelogPath, version) {
  const content = readFileSync(changelogPath, 'utf8')
  const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headingPattern = new RegExp(`^##\\s+${escapedVersion}\\s+-.*$`, 'm')
  const match = headingPattern.exec(content)
  if (!match) {
    throw new Error(`CHANGELOG.md 缺少版本 "${version}" 的章节（需以 "## ${version} -" 开头）`)
  }

  const afterHeading = content.slice(match.index + match[0].length)
  const nextHeading = /^##\s+\S+/m.exec(afterHeading)
  const section = nextHeading ? afterHeading.slice(0, nextHeading.index) : afterHeading
  const trimmed = section.trim()
  if (!trimmed) {
    throw new Error(`CHANGELOG.md 中 "${version}" 章节内容为空`)
  }
  return trimmed
}

function collectReleaseBundleAssets(version) {
  const bundleDir = join(REPO_ROOT, 'dist', 'release-bundles')
  if (!existsSync(bundleDir)) return []
  return readdirSync(bundleDir)
    .filter(name => (name.startsWith('scale-engine-') && name.endsWith(`-v${version}.zip`)) || name === 'SHA256SUMS.txt')
    .sort()
    .map(name => join(bundleDir, name))
}

function queryPublishedVersion(pkgName, version, registry, env = process.env) {
  const res = runNpmCapture(['view', `${pkgName}@${version}`, 'version', '--registry', registry, '--prefer-online'], REPO_ROOT, env)
  if (res.status === 0 && res.stdout === version) return version
  return ''
}

function hasRemote(remoteName) {
  const res = runCapture('git', ['remote', 'get-url', remoteName], { cwd: REPO_ROOT, shell: false })
  return res.status === 0 && Boolean(res.stdout)
}

function checkGhAvailable() {
  const res = runCapture('gh', ['--version'], { cwd: REPO_ROOT, shell: false })
  return res.status === 0
}

function checkGhAuthed(env = process.env) {
  const res = runCapture('gh', ['auth', 'status'], { cwd: REPO_ROOT, env, shell: false })
  return res.status === 0
}

function checkNpmUser(registry, env = process.env) {
  const res = runNpmCapture(['whoami', '--registry', registry], REPO_ROOT, env)
  if (res.status === 0 && res.stdout) return res.stdout
  return ''
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    return
  }

  quietTextLogs = shouldSilenceTextLogs(opts)
  try {
    await runMain(opts)
  } finally {
    quietTextLogs = false
  }
}

async function runMain(opts) {

  logPhase('Phase 0: 预检仓库状态与版本元数据')
  if (existsSync(join(REPO_ROOT, '.git', 'MERGE_HEAD')) || existsSync(join(REPO_ROOT, '.git', 'REBASE_HEAD'))) {
    throw new Error('检测到未完成的 Git 合并或变基（存在 MERGE_HEAD / REBASE_HEAD）。请先解决冲突并完成提交，或执行 `git merge --abort` / `git rebase --abort` 后重试。')
  }

  const dirtyLines = runGit(['status', '--porcelain']).split(/\r?\n/).filter(Boolean)
  if (dirtyLines.length > 0 && !opts.allowDirty) {
    throw new Error(`工作区存在未提交改动，请先提交或清理：\n${dirtyLines.slice(0, 10).join('\n')}`)
  }

  const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const companionMeta = COMPANION_PLUGINS.map((item) => {
    const pkg = JSON.parse(readFileSync(join(item.dir, 'package.json'), 'utf8'))
    return {
      id: item.id,
      dir: item.dir,
      name: String(pkg.name ?? ''),
      version: String(pkg.version ?? '').trim(),
    }
  })
  const pluginPkg = companionMeta[0]
  const version = String(rootPkg.version ?? '').trim()
  const pluginVersion = pluginPkg.version
  const tagName = `v${version}`

  const changelogNotes = extractChangelogNotes(join(REPO_ROOT, 'CHANGELOG.md'), version)
  const sourceBranch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'])
  const headSha = runGit(['rev-parse', 'HEAD'])
  const originUrl = hasRemote('origin') ? runGit(['remote', 'get-url', 'origin']) : ''
  const giteeUrl = hasRemote('gitee') ? runGit(['remote', 'get-url', 'gitee']) : ''

  logInfo(`主包: ${rootPkg.name}@${version}`)
  for (const companion of companionMeta) {
    logInfo(`伴生插件: ${companion.name}@${companion.version}`)
  }
  logInfo(`当前分支: ${sourceBranch} (${headSha.slice(0, 8)}) -> 目标分支: ${opts.mergeMaster ? opts.targetBranch : sourceBranch}`)
  logInfo(`目标 Tag: ${tagName} | Registry: ${opts.registry}`)
  logInfo(`CHANGELOG 章节已就绪（${changelogNotes.split(/\r?\n/).length} 行）`)

  logPhase('Phase 1: 检查 npm 与 GitHub 登录授权状态')
  const netEnv = resolveNetworkEnv(process.env, opts.proxy, { quiet: opts.planOnly && opts.json })
  let npmUser = checkNpmUser(opts.registry, netEnv)
  if (npmUser) {
    logInfo(`npm 已授权登录: ${npmUser}`)
  } else if (opts.dryRun) {
    logInfo(`[dry-run] npm 尚未登录（正式执行时将自动拉起 npm login --registry=${opts.registry}）`)
  } else {
    logInfo(`npm 尚未登录或凭据已过期，正在启动 npm login（请按终端/浏览器提示完成授权）...`)
    const loginArgs = process.stdin.isTTY && process.stdout.isTTY
      ? ['login', '--auth-type=web', '--registry', opts.registry]
      : ['login', '--registry', opts.registry]
    runNpmInherit(loginArgs, REPO_ROOT, netEnv)
    npmUser = checkNpmUser(opts.registry, netEnv)
    if (!npmUser) {
      throw new Error('npm 登录完成后仍无法读取 npm whoami，请检查账号或网络')
    }
    logInfo(`npm 授权成功: ${npmUser}`)
  }

  const ghInstalled = !opts.skipGithubRelease && checkGhAvailable()
  let ghAuthed = ghInstalled ? checkGhAuthed(netEnv) : false
  if (!opts.skipGithubRelease) {
    if (!ghInstalled) {
      logInfo('未检测到 gh CLI，正式执行时将跳过 GitHub Release（仍可手动或由 tag CI 创建）')
    } else if (ghAuthed) {
      logInfo('GitHub CLI (gh) 已授权登录')
    } else if (opts.dryRun) {
      logInfo('[dry-run] gh 尚未登录（正式执行时将自动拉起 gh auth login）')
    } else {
      logInfo('GitHub CLI 尚未授权，正在启动 gh auth login（请完成授权）...')
      runInherit('gh', ['auth', 'login'], { cwd: REPO_ROOT, env: netEnv, shell: false })
      ghAuthed = checkGhAuthed(netEnv)
      if (!ghAuthed) {
        throw new Error('gh auth login 后仍未检测到有效授权')
      }
      logInfo('GitHub CLI 授权成功')
    }
  }

  logPhase('Phase 2: 检查并合入生产分支')
  const willMergeToTarget = opts.mergeMaster && sourceBranch !== opts.targetBranch
  let divergence = ''
  if (willMergeToTarget) {
    const revCheck = runCapture('git', ['rev-list', '--left-right', '--count', `${opts.targetBranch}...${sourceBranch}`], { cwd: REPO_ROOT, shell: false })
    divergence = revCheck.status === 0 ? revCheck.stdout : 'unknown'
  }

  if (opts.planOnly) {
    const plan = {
      ok: true,
      dryRun: opts.dryRun,
      planOnly: true,
      repoRoot: REPO_ROOT,
      mainPackage: { name: rootPkg.name, version },
      pluginPackage: { name: pluginPkg.name, version: pluginVersion },
      companionPackages: companionMeta.map(({ id, name, version: pkgVer }) => ({ id, name, version: pkgVer })),
      platformPluginBundles: { count: 10, dir: 'dist/release-bundles' },
      tag: tagName,
      registry: opts.registry,
      sourceBranch,
      targetBranch: opts.mergeMaster ? opts.targetBranch : sourceBranch,
      willMergeToTarget,
      divergence,
      auth: {
        npmUser: npmUser || null,
        ghInstalled,
        ghAuthed,
      },
      remotes: {
        origin: originUrl || null,
        gitee: giteeUrl || null,
      },
      steps: [
        willMergeToTarget ? `合入 ${sourceBranch} -> ${opts.targetBranch}` : `留在分支 ${sourceBranch}`,
        opts.skipAudit ? '跳过 npm audit' : '运行 npm audit --omit=dev --audit-level=high',
        '运行 health / typecheck / lint / build / release:verify-manifest --require-sha / release:plugins / eval:golden / test / E2E / smoke / pack / companion subpackages',
        `幂等发布 ${rootPkg.name}@${version} 与 ${companionMeta.map(c => `${c.name}@${c.version}`).join(', ')}`,
        `创建并推送 ${tagName}、推送 ${opts.mergeMaster ? opts.targetBranch : sourceBranch} 到 origin` + (giteeUrl && !opts.skipGitee ? ' 与 gitee（仅同步当前版本 Tag）' : ''),
        ghInstalled && !opts.skipGithubRelease ? `创建 GitHub Release ${tagName}（附带 10 平台插件 ZIP 与 SHA256SUMS.txt）` : '跳过 GitHub Release',
        giteeUrl && !opts.skipGitee ? `同步 Gitee 单版本 Release ${tagName}（设置 GITEE_TOKEN 时自动创建）` : '跳过 Gitee 同步',
        opts.skipPostSmoke ? '跳过发布后 Registry 实装回测' : '运行发布后 post-publish-smoke --mode registry',
      ],
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`)
    } else {
      for (const step of plan.steps) logInfo(`[plan] ${step}`)
    }
    return
  }

  let releaseSha = headSha
  const releaseBranch = opts.mergeMaster ? opts.targetBranch : sourceBranch

  if (willMergeToTarget) {
    if (opts.dryRun) {
      logInfo(`[dry-run] 将把 ${sourceBranch} 合入 ${opts.targetBranch}（当前分歧度 ${opts.targetBranch}...${sourceBranch}: ${divergence}）`)
    } else {
      logInfo(`同步 origin/${opts.targetBranch} 并合入 ${sourceBranch}...`)
      runGit(['fetch', 'origin', opts.targetBranch], { env: netEnv })
      runGit(['checkout', opts.targetBranch])
      const ffOrigin = runCapture('git', ['merge', '--ff-only', `origin/${opts.targetBranch}`], { cwd: REPO_ROOT, shell: false })
      if (ffOrigin.status !== 0) {
        throw new Error(`本地 ${opts.targetBranch} 无法 fast-forward 到 origin/${opts.targetBranch}，请先手动对齐:\n${ffOrigin.stderr || ffOrigin.stdout}`)
      }
      const isAncestor = runCapture('git', ['merge-base', '--is-ancestor', opts.targetBranch, sourceBranch], { cwd: REPO_ROOT, shell: false })
      try {
        if (isAncestor.status === 0) {
          runGit(['merge', '--ff-only', sourceBranch])
        } else {
          runGit(['merge', '--no-ff', sourceBranch, '-m', `release: merge ${sourceBranch} for ${tagName}`])
        }
      } catch (err) {
        throw new Error(`合入 ${opts.targetBranch} 失败（可能存在冲突），请先解决冲突并提交或执行 \`git merge --abort\` 后重试。\n${err instanceof Error ? err.message : String(err)}`)
      }
      releaseSha = runGit(['rev-parse', 'HEAD'])
      logInfo(`已合入 ${opts.targetBranch}，发布基准 Commit: ${releaseSha}`)
    }
  } else {
    logInfo(`已在目标分支 ${releaseBranch}，基准 Commit: ${releaseSha}`)
  }

  logPhase('Phase 3: 构建产物、SHA 绑定 Manifest 与全套发版门禁')
  runNpmInherit(['run', 'learning:health'], REPO_ROOT)
  runNpmInherit(['run', 'docs:health'], REPO_ROOT)
  if (!opts.skipAudit) {
    runNpmInherit(['audit', '--omit=dev', '--audit-level=high', '--registry', opts.registry], REPO_ROOT, netEnv)
  } else {
    logInfo('已按 --skip-audit 跳过生产依赖审计')
  }
  runNpmInherit(['run', 'typecheck'], REPO_ROOT)
  runNpmInherit(['run', 'lint', '--', '--quiet'], REPO_ROOT)
  runNpmInherit(['run', 'build'], REPO_ROOT)

  runInherit(
    process.execPath,
    ['scripts/release/verify-release-manifest.mjs', '--expected-version', version, '--expected-sha', releaseSha, '--require-sha'],
    { cwd: REPO_ROOT, shell: false },
  )
  runNpmInherit(['run', 'release:plugins'], REPO_ROOT)

  runNpmInherit(['run', 'eval:golden'], REPO_ROOT)
  if (opts.fullTests) {
    runNpmInherit(['test'], REPO_ROOT)
  } else if (!opts.skipTests) {
    runNpmInherit(['run', 'test:quick'], REPO_ROOT)
  } else {
    logInfo('已按 --skip-tests 跳过 Vitest 执行')
  }

  if (!opts.skipE2e) {
    runNpmInherit(['run', 'test:e2e'], REPO_ROOT)
  } else {
    logInfo('已按 --skip-e2e 跳过浏览器 E2E')
  }

  runNpmInherit(['run', 'smoke:package'], REPO_ROOT)
  runNpmInherit(['run', 'smoke:tarball'], REPO_ROOT)
  runNpmInherit(['pack', '--dry-run'], REPO_ROOT)

  for (const companion of companionMeta) {
    logInfo(`校验并构建伴生子包: ${companion.name}@${companion.version} (${companion.id})`)
    runNpmInherit(['run', 'typecheck'], companion.dir)
    runNpmInherit(['run', 'build'], companion.dir)
    runNpmInherit(['pack', '--dry-run'], companion.dir)
  }

  logPhase('Phase 4: 幂等发布主包与伴生插件到 npm')
  const existingMain = queryPublishedVersion(rootPkg.name, version, opts.registry, netEnv)
  const otpArgs = opts.otp ? ['--otp', opts.otp] : []

  if (existingMain) {
    logInfo(`${rootPkg.name}@${version} 已存在于 Registry，跳过发布`)
  } else if (opts.dryRun) {
    logInfo(`[dry-run] 将执行: npm publish --access public --registry ${opts.registry} (${rootPkg.name}@${version})`)
  } else {
    logInfo(`发布主包 ${rootPkg.name}@${version}（如开启 2FA 请按浏览器/终端提示完成授权）...`)
    await publishPackageWithRetry({
      name: rootPkg.name,
      version,
      cwd: REPO_ROOT,
      registry: opts.registry,
      otpArgs,
      env: netEnv,
    })
  }

  for (const companion of companionMeta) {
    const existingCompanion = queryPublishedVersion(companion.name, companion.version, opts.registry, netEnv)
    if (existingCompanion) {
      logInfo(`${companion.name}@${companion.version} 已存在于 Registry，跳过发布`)
    } else if (opts.dryRun) {
      logInfo(`[dry-run] 将执行: npm publish --access public --registry ${opts.registry} (${companion.name}@${companion.version} in packages/${companion.id})`)
    } else {
      logInfo(`发布伴生插件 ${companion.name}@${companion.version}...`)
      await publishPackageWithRetry({
        name: companion.name,
        version: companion.version,
        cwd: companion.dir,
        registry: opts.registry,
        otpArgs,
        env: netEnv,
      })
    }
  }

  logPhase('Phase 5: 创建 Tag、推送远端与同步 GitHub / Gitee Release')
  const releaseAssets = collectReleaseBundleAssets(version)
  if (opts.dryRun) {
    logInfo(`[dry-run] 将创建/复核 Tag ${tagName} 并推送 ${releaseBranch} 与 ${tagName} 到 origin`)
    if (ghInstalled && !opts.skipGithubRelease) {
      logInfo(`[dry-run] 将通过 gh release create ${tagName} 创建 GitHub Release 并附带 ${releaseAssets.length} 个平台插件资产`)
    }
    if (giteeUrl && !opts.skipGitee) {
      logInfo(`[dry-run] 将推送 ${releaseBranch} 与 ${tagName} 到 gitee 远端并按 --tag ${tagName} 同步 Gitee Release`)
    }
  } else {
    const tagCheck = runCapture('git', ['rev-parse', '-q', '--verify', `refs/tags/${tagName}`], { cwd: REPO_ROOT, shell: false })
    if (tagCheck.status === 0) {
      const tagCommit = runGit(['rev-list', '-n', '1', tagName])
      if (tagCommit !== releaseSha) {
        throw new Error(`本地 Tag ${tagName} 已存在但指向 ${tagCommit}，与当前发布 Commit ${releaseSha} 不一致。如确认需重建请先手动执行: git tag -d ${tagName}`)
      }
      logInfo(`Tag ${tagName} 已存在且指向 ${releaseSha.slice(0, 8)}，直接复用`)
    } else {
      runGit(['tag', '-a', tagName, '-m', `Release ${tagName}`])
      logInfo(`已创建 Annotated Tag: ${tagName}`)
    }

    if (originUrl) {
      logInfo(`推送 ${releaseBranch} 与 ${tagName} 到 origin...`)
      runInherit('git', ['push', 'origin', releaseBranch], { cwd: REPO_ROOT, env: netEnv, shell: false })
      runInherit('git', ['push', 'origin', tagName], { cwd: REPO_ROOT, env: netEnv, shell: false })
    }

    if (ghAuthed && !opts.skipGithubRelease) {
      const ghView = runCapture('gh', ['release', 'view', tagName], { cwd: REPO_ROOT, env: netEnv, shell: false })
      if (ghView.status === 0) {
        logInfo(`GitHub Release ${tagName} 已存在，跳过创建`)
      } else {
        const tmpDir = mkdtempSync(join(tmpdir(), 'scale-gh-release-'))
        const notesFile = join(tmpDir, 'notes.md')
        try {
          writeFileSync(notesFile, `${changelogNotes}\n`, 'utf8')
          runInherit(
            'gh',
            ['release', 'create', tagName, '--title', tagName, '--notes-file', notesFile, ...releaseAssets],
            { cwd: REPO_ROOT, env: netEnv, shell: false },
          )
        } finally {
          rmSync(tmpDir, { recursive: true, force: true })
        }
      }
    }

    if (giteeUrl && !opts.skipGitee) {
      try {
        logInfo(`推送 ${releaseBranch} 与 ${tagName} 到 gitee...`)
        runInherit('git', ['push', 'gitee', releaseBranch], { cwd: REPO_ROOT, env: netEnv, shell: false })
        runInherit('git', ['push', 'gitee', tagName], { cwd: REPO_ROOT, env: netEnv, shell: false })
        if (process.env.GITEE_TOKEN) {
          const syncEnv = { ...netEnv }
          if (!syncEnv.GITHUB_TOKEN && !syncEnv.GH_TOKEN && ghAuthed) {
            const ghTok = runCapture('gh', ['auth', 'token'], { cwd: REPO_ROOT, env: netEnv, shell: false })
            if (ghTok.status === 0 && ghTok.stdout) syncEnv.GH_TOKEN = ghTok.stdout
          }
          runInherit(
            process.execPath,
            ['scripts/release/sync-gitee-releases.mjs', '--tag', tagName, '--gitee-owner', 'hongmaple', '--gitee-repo', 'scale-engine'],
            { cwd: REPO_ROOT, env: syncEnv, shell: false },
          )
        } else {
          logInfo(`未设置 GITEE_TOKEN，已推送 gitee 分支与 Tag ${tagName}，跳过 Gitee Release 创建（如需同步可稍后执行: npm run release:sync-gitee -- --tag ${tagName}）`)
        }
      } catch (err) {
        logInfo(`Gitee 同步失败（不影响已完成的 npm/GitHub 发布），可稍后重试: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  logPhase('Phase 6: 发布后 Registry 实装回测')
  if (opts.dryRun || opts.skipPostSmoke) {
    logInfo(opts.dryRun ? '[dry-run] 已跳过发布后 Registry 实装回测' : '已按 --skip-post-smoke 跳过发布后 Registry 实装回测')
  } else {
    runInherit(
      process.execPath,
      [
        'scripts/release/post-publish-smoke.mjs',
        '--mode',
        'registry',
        '--version',
        version,
        '--expected-sha',
        releaseSha,
        '--plugin-version',
        pluginVersion,
        '--registry',
        opts.registry,
      ],
      { cwd: REPO_ROOT, env: netEnv, shell: false },
    )
  }

  logPhase(opts.dryRun ? '预演完成（未改动分支/Tag/Registry）' : '本地发版推送全流程完成')
  logInfo(`主包: https://www.npmjs.com/package/${rootPkg.name}/v/${version}`)
  for (const companion of companionMeta) {
    logInfo(`伴生插件 (${companion.id}): https://www.npmjs.com/package/${companion.name}/v/${companion.version}`)
  }
  logInfo(`Release: https://github.com/hongmaple0820/scale-engine/releases/tag/${tagName}`)
  logInfo(`Commit: ${releaseSha}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`\n[local-release] ERROR: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  })
}
