#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkSiteSync } from '../release/check-site-sync.mjs'
import { buildOrCheckCompanionDocs } from '../release/build-companion-docs.mjs'

const DEFAULT_CORE_DOCS = [
  'README.md',
  'AGENTS.md',
  'CLAUDE.md',
  'docs/README.md',
  'docs/guides/GETTING_STARTED.md',
  'docs/guides/DEVELOPMENT_WORKFLOW.md',
  'docs/workflow/README.md',
  'docs/workflow/GATES_AND_SCORE.md',
]

const DEFAULT_CONFIG_FILES = [
  'package.json',
  '.agent/project.json',
  '.scale/verification.json',
  '.scale/skills.json',
  '.scale/memory-providers.json',
  '.scale/resource-policy.json',
  '.scale/workspace.json',
  '.scale/workflow.profile.json',
]

const ROOT_ARTIFACT_EXTENSIONS = new Set([
  '.7z',
  '.gif',
  '.har',
  '.jpeg',
  '.jpg',
  '.log',
  '.mov',
  '.mp4',
  '.png',
  '.tar',
  '.tgz',
  '.trace',
  '.webm',
  '.zip',
])

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'test-results',
  'playwright-report',
])

const MOJIBAKE_PATTERNS = [
  /\uFFFD/,
  /(?:Ã.|Â.|â€™|â€œ|â€�|â€“|â€”)/,
  /(?:鈥|鉁|锛|閫|瀛|涔|鐨|瑙|璇|浠|闂|妫|鏂){2,}/,
]

const MERGE_MARKER_PATTERN = /^(<<<<<<<|=======|>>>>>>>)(?: .*)?$/m
const SECRET_PATTERN = /\b(password|secret|token|api[_-]?key|access[_-]?key)\b\s*[:=]\s*['"]?[A-Za-z0-9_./+=-]{16,}/i

function normalizePath(path) {
  return path.replace(/\\/g, '/')
}

function toDisplayPath(root, path) {
  return normalizePath(relative(root, path))
}

function readText(path) {
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
}

function command(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

function trackedAndUntrackedChanges(root) {
  return Array.from(new Set([
    ...command(root, ['diff', '--name-only', 'HEAD']),
    ...command(root, ['ls-files', '--others', '--exclude-standard']),
  ])).map(normalizePath)
}

function loadResourcePolicy(root) {
  const path = join(root, '.scale', 'resource-policy.json')
  if (!existsSync(path)) return { maxGitFileSizeBytes: 5 * 1024 * 1024 }
  try {
    const policy = JSON.parse(readText(path))
    return {
      maxGitFileSizeBytes: Number(policy.maxGitFileSizeBytes) || 5 * 1024 * 1024,
    }
  } catch {
    return { maxGitFileSizeBytes: 5 * 1024 * 1024 }
  }
}

function findDuplicateJsonKeys(text) {
  let i = 0
  const duplicates = []

  function fail(message) {
    throw new Error(`${message} at offset ${i}`)
  }

  function skipWhitespace() {
    while (/\s/.test(text[i] || '')) i += 1
  }

  function parseString() {
    skipWhitespace()
    if (text[i] !== '"') fail('expected string')
    const start = i
    i += 1
    while (i < text.length) {
      const char = text[i]
      if (char === '\\') {
        i += 2
        continue
      }
      if (char === '"') {
        i += 1
        return JSON.parse(text.slice(start, i))
      }
      i += 1
    }
    fail('unterminated string')
  }

  function parsePrimitive() {
    const start = i
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i += 1
    if (start === i) fail('expected value')
  }

  function parseArray(path) {
    i += 1
    skipWhitespace()
    if (text[i] === ']') {
      i += 1
      return
    }
    let index = 0
    while (i < text.length) {
      parseValue([...path, String(index)])
      index += 1
      skipWhitespace()
      if (text[i] === ',') {
        i += 1
        continue
      }
      if (text[i] === ']') {
        i += 1
        return
      }
      fail('expected comma or closing array')
    }
  }

  function parseObject(path) {
    i += 1
    const seen = new Set()
    skipWhitespace()
    if (text[i] === '}') {
      i += 1
      return
    }
    while (i < text.length) {
      const key = parseString()
      const keyPath = [...path, key].join('.') || key
      if (seen.has(key)) duplicates.push(keyPath)
      seen.add(key)
      skipWhitespace()
      if (text[i] !== ':') fail('expected colon')
      i += 1
      parseValue([...path, key])
      skipWhitespace()
      if (text[i] === ',') {
        i += 1
        skipWhitespace()
        continue
      }
      if (text[i] === '}') {
        i += 1
        return
      }
      fail('expected comma or closing object')
    }
  }

  function parseValue(path) {
    skipWhitespace()
    const char = text[i]
    if (char === '{') return parseObject(path)
    if (char === '[') return parseArray(path)
    if (char === '"') {
      parseString()
      return
    }
    parsePrimitive()
  }

  parseValue([])
  skipWhitespace()
  if (i < text.length) fail('unexpected trailing content')
  return duplicates
}

function inspectTextFile(root, relPath, failures, detail) {
  const path = join(root, relPath)
  if (!existsSync(path)) {
    failures.push({ id: 'source-doc-health', file: relPath, message: 'required maintained document is missing' })
    return
  }
  const text = readText(path)
  detail.documents += 1
  if (MERGE_MARKER_PATTERN.test(text)) {
    failures.push({ id: 'source-doc-health', file: relPath, message: 'merge marker detected' })
  }
  if (MOJIBAKE_PATTERNS.some(pattern => pattern.test(text))) {
    failures.push({ id: 'source-doc-health', file: relPath, message: 'possible mojibake or replacement characters detected' })
  }
  if (SECRET_PATTERN.test(text)) {
    failures.push({ id: 'source-doc-health', file: relPath, message: 'possible hardcoded secret detected' })
  }
}

function checkSourceDocHealth(root) {
  const failures = []
  const detail = { documents: 0 }
  for (const relPath of DEFAULT_CORE_DOCS) inspectTextFile(root, relPath, failures, detail)
  return { id: 'source-doc-health', failures, detail }
}

function checkConfigHealth(root) {
  const failures = []
  const detail = { files: 0 }
  for (const relPath of DEFAULT_CONFIG_FILES) {
    const path = join(root, relPath)
    if (!existsSync(path)) continue
    detail.files += 1
    const text = readText(path)
    try {
      JSON.parse(text)
    } catch (error) {
      failures.push({ id: 'config-health', file: relPath, message: `invalid JSON: ${error.message}` })
      continue
    }
    try {
      const duplicates = findDuplicateJsonKeys(text)
      for (const duplicate of duplicates) {
        failures.push({ id: 'config-health', file: relPath, message: `duplicate JSON key: ${duplicate}` })
      }
    } catch (error) {
      failures.push({ id: 'config-health', file: relPath, message: `duplicate-key scan failed: ${error.message}` })
    }
  }
  return { id: 'config-health', failures, detail }
}

function checkChangeDocumentationCoupling(root) {
  const changedFiles = trackedAndUntrackedChanges(root)
  const workflowImpact = changedFiles.filter(file =>
    file.startsWith('src/') ||
    file.startsWith('scripts/') ||
    file.startsWith('.github/workflows/') ||
    file.startsWith('.agent/') ||
    file.startsWith('.scale/') ||
    file === 'package.json' ||
    file === 'Makefile'
  )
  const docImpact = changedFiles.filter(file =>
    file === 'README.md' ||
    file === 'AGENTS.md' ||
    file === 'CLAUDE.md' ||
    file.startsWith('docs/workflow/') ||
    file.startsWith('docs/guides/') ||
    file.startsWith('docs/start/')
  )
  const failures = []
  if (workflowImpact.length > 0 && docImpact.length === 0) {
    failures.push({
      id: 'change-documentation-coupling',
      message: 'workflow/source/config changes require an entry doc, workflow doc, guide, or start doc update',
      files: workflowImpact.slice(0, 20),
    })
  }
  return {
    id: 'change-documentation-coupling',
    failures,
    detail: { changedFiles: changedFiles.length, workflowImpact: workflowImpact.length, docImpact: docImpact.length },
  }
}

function checkRootArtifactPlacement(root) {
  const failures = []
  const entries = readdirSync(root, { withFileTypes: true })
  let inspectedRootFiles = 0
  for (const entry of entries) {
    if (!entry.isFile()) continue
    inspectedRootFiles += 1
    const relPath = entry.name
    const lower = entry.name.toLowerCase()
    const ext = extname(lower)
    if (ROOT_ARTIFACT_EXTENSIONS.has(ext)) {
      failures.push({
        id: 'root-artifact-placement',
        file: relPath,
        message: 'runtime/media/archive artifact must be moved under docs/assets, tests/artifacts, .scale/reports, or .agent/logs',
      })
    }
  }
  return { id: 'root-artifact-placement', failures, detail: { inspectedRootFiles } }
}

function checkChangedFileSizePolicy(root) {
  const policy = loadResourcePolicy(root)
  const changedFiles = trackedAndUntrackedChanges(root)
  const failures = []
  let oversizedFiles = 0
  for (const file of changedFiles) {
    const path = join(root, file)
    if (!existsSync(path)) continue
    const stat = statSync(path)
    if (!stat.isFile()) continue
    if (stat.size > policy.maxGitFileSizeBytes) {
      oversizedFiles += 1
      failures.push({
        id: 'changed-file-size-policy',
        file,
        message: `changed file exceeds maxGitFileSizeBytes (${stat.size} > ${policy.maxGitFileSizeBytes})`,
      })
    }
  }
  return {
    id: 'changed-file-size-policy',
    failures,
    detail: { maxGitFileSizeBytes: policy.maxGitFileSizeBytes, oversizedFiles },
  }
}

function markdownFilesForLinkCheck(root) {
  const changedMarkdown = trackedAndUntrackedChanges(root).filter(file => file.endsWith('.md'))
  return Array.from(new Set([...DEFAULT_CORE_DOCS, ...changedMarkdown]))
    .filter(file => existsSync(join(root, file)))
}

function extractMarkdownTargets(text) {
  const targets = []
  const pattern = /!?\[[^\]]*]\(([^)]+)\)/g
  let match
  while ((match = pattern.exec(text))) {
    const rawTarget = match[1].trim()
    if (!rawTarget || rawTarget.startsWith('#')) continue
    if (/^(https?:|mailto:|tel:)/i.test(rawTarget)) continue
    targets.push(rawTarget.split('#')[0])
  }
  return targets.filter(Boolean)
}

function checkMarkdownLinkHealth(root) {
  const failures = []
  const files = markdownFilesForLinkCheck(root)
  let links = 0
  for (const relPath of files) {
    const path = join(root, relPath)
    const text = readText(path)
    for (const target of extractMarkdownTargets(text)) {
      links += 1
      const cleanTarget = decodeURI(target)
      const resolved = resolve(dirname(path), cleanTarget)
      if (!resolved.startsWith(root) || (!existsSync(resolved))) {
        failures.push({ id: 'markdown-link-health', file: relPath, message: `broken internal markdown link: ${target}` })
      }
    }
  }
  return { id: 'markdown-link-health', failures, detail: { documents: files.length, links } }
}

function checkCliCommandContract(root) {
  const failures = []
  const detail = { cliCommands: 0, documents: 0, usedCommands: 0 }
  const fail = message => failures.push({ id: 'cli-command-contract', message })

  const cliPath = join(root, 'src', 'api', 'cli.ts')
  if (!existsSync(cliPath)) {
    fail('src/api/cli.ts is missing; cannot verify documented commands')
    return { id: 'cli-command-contract', failures, detail }
  }
  const cliText = readText(cliPath)
  const commands = new Set()
  const commandPattern = /^ {4}'?([a-zA-Z][a-zA-Z0-9-]*)'?: (?:lazy\(|defineCommand\()/gm
  let commandMatch
  while ((commandMatch = commandPattern.exec(cliText))) commands.add(commandMatch[1])
  detail.cliCommands = commands.size
  if (!commands.size) {
    fail('no top-level commands found in src/api/cli.ts')
    return { id: 'cli-command-contract', failures, detail }
  }

  const documents = [
    'README.md',
    'README.en.md',
    'docs/guides/GETTING_STARTED.md',
    'docs/guides/LEARNING_PATH.md',
  ]
  const startDir = join(root, 'docs', 'start')
  if (existsSync(startDir)) {
    for (const entry of readdirSync(startDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md')) documents.push(`docs/start/${entry.name}`)
    }
  }

  const used = new Set()
  let requiredMajor = 0
  let requiredMinor = 0
  try {
    const engines = JSON.parse(readText(join(root, 'package.json'))).engines?.node ?? ''
    const parsed = /(\d+)\.(\d+)/.exec(engines)
    if (parsed) {
      requiredMajor = Number(parsed[1])
      requiredMinor = Number(parsed[2])
    }
  } catch { /* version check is skipped when engines cannot be parsed */ }

  for (const relPath of documents) {
    const path = join(root, relPath)
    if (!existsSync(path)) continue
    detail.documents += 1
    const text = readText(path)
    // 只检查代码块里的命令：正文里的反例（"没有 scale xxx"）不应算作用法。
    const blocks = Array.from(text.matchAll(/```[^\n]*\n([\s\S]*?)```/g), match => match[1])
    for (const block of blocks) {
      for (const match of block.matchAll(/\bscale[ \t]+([a-z][a-z0-9-]*)\b/g)) used.add(match[1])
    }
    for (const match of text.matchAll(/Node\.js[ \t]+(\d+)(?:\.(\d+))?\+/gi)) {
      const major = Number(match[1])
      const minor = Number(match[2] ?? 0)
      if (requiredMajor && (major < requiredMajor || (major === requiredMajor && minor < requiredMinor))) {
        failures.push({
          id: 'cli-command-contract',
          file: relPath,
          message: `documented Node.js ${match[1]}+ is below package.json engines.node minimum ${requiredMajor}.${requiredMinor}`,
        })
      }
    }
  }

  detail.usedCommands = used.size
  for (const name of used) {
    if (!commands.has(name)) {
      failures.push({
        id: 'cli-command-contract',
        message: `documented command "scale ${name}" is not registered in src/api/cli.ts`,
      })
    }
  }
  return { id: 'cli-command-contract', failures, detail }
}

const COMPANION_LOCAL_PATH_RE = /[A-Za-z]:[\\/](?:project|Users|Program Files)\b/i
const COMPANION_TEXT_EXTS = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.yml', '.yaml'])

function scanDirForLocalPaths(dir, root, failures, id) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      scanDirForLocalPaths(full, root, failures, id)
      continue
    }
    if (!COMPANION_TEXT_EXTS.has(extname(entry.name).toLowerCase())) continue
    const text = readText(full)
    const match = COMPANION_LOCAL_PATH_RE.exec(text)
    if (match) {
      failures.push({
        id,
        file: toDisplayPath(root, full),
        message: `hardcoded local machine path leaked in distributed plugin artifact: ${match[0]}`,
      })
    }
  }
}

function checkCompanionPluginHygiene(root) {
  const failures = []
  const docsResult = buildOrCheckCompanionDocs(root, { check: true })
  for (const message of docsResult.errors) {
    failures.push({ id: 'companion-plugin-hygiene', message })
  }
  const magpieDist = join(root, 'packages', 'magpie-scale', 'dist')
  if (existsSync(magpieDist)) {
    const offlineMcp = join(magpieDist, 'bin', 'offline', 'scale-mcp.mjs')
    if (!existsSync(offlineMcp) || statSync(offlineMcp).size < 4096) {
      failures.push({
        id: 'companion-plugin-hygiene',
        file: 'packages/magpie-scale/dist/bin/offline/scale-mcp.mjs',
        message: 'magpie-scale dist is missing standalone offline runtime (run npm run build:subpackages)',
      })
    }
    scanDirForLocalPaths(magpieDist, root, failures, 'companion-plugin-hygiene')
  }
  const opencodeDist = join(root, 'packages', 'opencode-scale', 'dist')
  if (existsSync(opencodeDist)) {
    scanDirForLocalPaths(opencodeDist, root, failures, 'companion-plugin-hygiene')
  }
  return {
    id: 'companion-plugin-hygiene',
    failures,
    detail: { checkedFiles: docsResult.checkedFiles, packages: docsResult.packages },
  }
}

function checkReleaseDeploymentCoupling(root) {
  const failures = []
  const detail = { checkedFiles: 0, wranglerSpec: '' }
  const relDocPath = 'docs/guides/RELEASE_DEPLOYMENT.md'
  const setupSecretsPath = 'scripts/setup-secrets.mjs'
  const deploySitePath = 'scripts/deploy-site.mjs'
  const deployPs1Path = 'scripts/deploy-site.ps1'
  const deployShPath = 'scripts/deploy-site.sh'
  const cfWorkflowPath = '.github/workflows/deploy-cloudflare-pages.yml'
  const siteLinksPath = 'docs/site-links.js'
  const siteHtmlPath = 'docs/index.html'
  const siteJsPath = 'docs/site.js'
  const readmePath = 'README.md'
  const readmeEnPath = 'README.en.md'
  const pkgPath = 'package.json'

  const requiredFiles = [
    relDocPath, setupSecretsPath, deploySitePath, deployPs1Path, deployShPath,
    cfWorkflowPath, siteLinksPath, siteHtmlPath, siteJsPath, readmePath, readmeEnPath, pkgPath,
  ]
  const contents = new Map()
  for (const relPath of requiredFiles) {
    const absPath = join(root, relPath)
    if (!existsSync(absPath)) {
      failures.push({
        id: 'release-deployment-coupling',
        file: relPath,
        message: `required release/deployment file is missing: ${relPath}`,
      })
      continue
    }
    detail.checkedFiles += 1
    contents.set(relPath, readText(absPath))
  }
  if (failures.length > 0) {
    return { id: 'release-deployment-coupling', failures, detail }
  }

  const relDoc = contents.get(relDocPath)
  const setupSecrets = contents.get(setupSecretsPath)
  const deploySite = contents.get(deploySitePath)
  const deployPs1 = contents.get(deployPs1Path)
  const deploySh = contents.get(deployShPath)
  const cfWorkflow = contents.get(cfWorkflowPath)
  const siteLinks = contents.get(siteLinksPath)
  const siteHtml = contents.get(siteHtmlPath)
  const siteJs = contents.get(siteJsPath)
  const readme = contents.get(readmePath)
  const readmeEn = contents.get(readmeEnPath)
  const pkgText = contents.get(pkgPath)

  const wranglerMatch = /const\s+WRANGLER_SPEC\s*=\s*['"](wrangler@[^'"]+)['"]/.exec(deploySite)
  const wranglerSpec = wranglerMatch ? wranglerMatch[1] : ''
  const wranglerVersion = wranglerSpec.replace(/^wrangler@/, '')
  detail.wranglerSpec = wranglerSpec

  if (!wranglerSpec) {
    failures.push({
      id: 'release-deployment-coupling',
      file: deploySitePath,
      message: 'scripts/deploy-site.mjs must pin WRANGLER_SPEC (e.g. wrangler@4.160.0)',
    })
  }
  for (const token of ['--target', '--dry-run', '--domain', '--pages-domain', 'subdomain', 'verifyHttps200']) {
    if (!deploySite.includes(token)) {
      failures.push({
        id: 'release-deployment-coupling',
        file: deploySitePath,
        message: `scripts/deploy-site.mjs is missing dual-deploy contract marker: ${token}`,
      })
    }
  }

  for (const token of ['--prompt', '--dry-run', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_PAGES_DOMAIN']) {
    if (!setupSecrets.includes(token)) {
      failures.push({
        id: 'release-deployment-coupling',
        file: setupSecretsPath,
        message: `scripts/setup-secrets.mjs is missing v2.8 contract marker: ${token}`,
      })
    }
  }

  if (/\bpages\s+domain\s+add\b/.test(cfWorkflow)) {
    failures.push({
      id: 'release-deployment-coupling',
      file: cfWorkflowPath,
      message: 'Cloudflare workflow must not call nonexistent "wrangler pages domain add"; use idempotent REST API',
    })
  }
  for (const token of ['wrangler-action@v3', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_PAGES_DOMAIN', '/pages/projects/scale-engine/domains', 'subdomain', 'exit 1']) {
    if (!cfWorkflow.includes(token)) {
      failures.push({
        id: 'release-deployment-coupling',
        file: cfWorkflowPath,
        message: `Cloudflare workflow is missing deployment contract marker: ${token}`,
      })
    }
  }
  if (wranglerVersion && !cfWorkflow.includes(`wranglerVersion: '${wranglerVersion}'`) && !cfWorkflow.includes(`wranglerVersion: "${wranglerVersion}"`)) {
    failures.push({
      id: 'release-deployment-coupling',
      file: cfWorkflowPath,
      message: `Cloudflare workflow wranglerVersion must match deploy-site.mjs (${wranglerVersion})`,
    })
  }

  const requiredDocTokens = [
    '--prompt',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_PAGES_DOMAIN',
    'scale-engine.hongmaple.top',
    'result.subdomain',
  ]
  if (wranglerSpec) requiredDocTokens.push(wranglerSpec)
  for (const token of requiredDocTokens) {
    if (!relDoc.includes(token)) {
      failures.push({
        id: 'release-deployment-coupling',
        file: relDocPath,
        message: `RELEASE_DEPLOYMENT.md must stay coupled with deployment scripts and document: ${token}`,
      })
    }
  }

  // v2.9 §13 双入口统一与防失联：单一数据源 + 页脚双入口 + 文档双地址 + 一键脚本三通道。
  const CF_SITE_URL = 'https://scale-engine.hongmaple.top/'
  const GH_SITE_URL = 'https://hongmaple0820.github.io/scale-engine/'
  const addFailure = (file, message) => failures.push({ id: 'release-deployment-coupling', file, message })

  for (const token of ['SCALE_SITE_LINKS', 'primary', 'mirror', CF_SITE_URL, GH_SITE_URL]) {
    if (!siteLinks.includes(token)) {
      addFailure(siteLinksPath, `docs/site-links.js must keep the dual-host entry source of truth: ${token}`)
    }
  }
  for (const token of [
    'id="siteLinks"', 'data-site-link="primary"', 'data-site-link="mirror"',
    CF_SITE_URL, GH_SITE_URL, 'site-links.js',
  ]) {
    if (!siteHtml.includes(token)) {
      addFailure(siteHtmlPath, `site footer must expose both hosted entries with readable URL fallback: ${token}`)
    }
  }
  const linksScriptAt = siteHtml.search(/<script[^>]+src=["'][^"']*site-links\.js/)
  const siteScriptAt = siteHtml.search(/<script[^>]+src=["'][^"']*site\.js/)
  if (linksScriptAt < 0 || siteScriptAt < 0 || linksScriptAt >= siteScriptAt) {
    addFailure(siteHtmlPath, 'docs/site-links.js must load before docs/site.js so the footer can resolve the source of truth')
  }
  for (const token of ['bindSiteLinks()', 'window.SCALE_SITE_LINKS', 'footerSitesTag', 'footerSitesAria', 'footerPrimary', 'footerMirror']) {
    if (!siteJs.includes(token)) {
      addFailure(siteJsPath, `docs/site.js must bind the dual-host footer entries from the data source: ${token}`)
    }
  }
  for (const [file, text] of [[readmePath, readme], [readmeEnPath, readmeEn], [relDocPath, relDoc]]) {
    for (const url of [CF_SITE_URL, GH_SITE_URL]) {
      if (!text.includes(url)) {
        addFailure(file, `${file} must show both official website entries (${url}) to avoid losing contact`)
      }
    }
  }
  if (!relDoc.includes('docs/site-links.js')) {
    addFailure(relDocPath, 'RELEASE_DEPLOYMENT.md must document the docs/site-links.js single source of truth')
  }
  for (const script of ['deploy:github', 'deploy:cloudflare', 'deploy:both', 'deploy:dry', 'secrets:dry']) {
    if (!pkgText.includes(`"${script}"`)) {
      addFailure(pkgPath, `package.json must provide the one-click script: ${script}`)
    }
  }
  if (!deployPs1.includes('deploy-site.mjs') || !deploySh.includes('deploy-site.mjs')) {
    addFailure(deployPs1Path, 'deploy-site.ps1 / deploy-site.sh must forward to deploy-site.mjs')
  }

  return { id: 'release-deployment-coupling', failures, detail }
}

const CHECKS = new Map([
  ['source-doc-health', checkSourceDocHealth],
  ['config-health', checkConfigHealth],
  ['change-documentation-coupling', checkChangeDocumentationCoupling],
  ['root-artifact-placement', checkRootArtifactPlacement],
  ['changed-file-size-policy', checkChangedFileSizePolicy],
  ['markdown-link-health', checkMarkdownLinkHealth],
  ['site-release-sync', checkSiteSync],
  ['cli-command-contract', checkCliCommandContract],
  ['companion-plugin-hygiene', checkCompanionPluginHygiene],
  ['release-deployment-coupling', checkReleaseDeploymentCoupling],
])

export function runDocsHealth(options = {}) {
  const root = resolve(options.root ?? process.cwd())
  const requestedChecks = options.checks?.length ? options.checks : Array.from(CHECKS.keys())
  const checks = []
  const failures = []

  for (const id of requestedChecks) {
    const check = CHECKS.get(id)
    if (!check) {
      failures.push({ id: 'unknown-check', message: `unknown docs-health check: ${id}` })
      continue
    }
    const result = check(root)
    checks.push({
      id: result.id,
      status: result.failures.length === 0 ? 'passed' : 'failed',
      detail: result.detail,
    })
    failures.push(...result.failures)
  }

  return {
    ok: failures.length === 0,
    root,
    checks,
    failures,
    warnings: [],
  }
}

function parseArgs(argv) {
  const options = { json: false, checks: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--json') {
      options.json = true
    } else if (arg === '--report') {
      options.report = argv[++i]
    } else if (arg === '--check') {
      options.checks.push(argv[++i])
    } else if (arg === '--root') {
      options.root = argv[++i]
    } else if (arg === '-h' || arg === '--help') {
      options.help = true
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return options
}

function printHuman(report) {
  for (const check of report.checks) {
    console.log(`[docs-health] ${check.id}: ${check.status}`)
  }
  for (const failure of report.failures) {
    const file = failure.file ? `${failure.file}: ` : ''
    console.error(`[docs-health] FAIL ${failure.id}: ${file}${failure.message}`)
  }
  console.log(report.ok ? '[docs-health] passed' : '[docs-health] failed')
}

function usage() {
  console.log(`Usage: node scripts/workflow/docs-health.mjs [--json] [--report path] [--check id] [--root path]

Checks:
  ${Array.from(CHECKS.keys()).join('\n  ')}`)
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    usage()
    return
  }
  const report = runDocsHealth(options)
  if (options.report) {
    const reportPath = resolve(options.root ?? process.cwd(), options.report)
    mkdirSync(dirname(reportPath), { recursive: true })
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    printHuman(report)
  }
  if (!report.ok) process.exit(1)
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === pathToFileURL(currentFile).href) {
  main()
}
