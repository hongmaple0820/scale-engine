#!/usr/bin/env node
/**
 * Portable Subsite Release-Time Master Data & QR Asset Syncer (v2.9, Zero External Dependencies, Node >= 18)
 *
 * Designed to run automatically during every subsite's own release / deploy / build pipeline:
 * 1. Fetches latest live snapshot from Dual Master Origins with automatic failover
 *    (`https://hongmaple.top` <-> `https://scale-os.hongmaple.top`):
 *    - JSON: /api/sponsors?surface=subsite, /api/works, /api/friends, /api/announcements, optional /api/theme/skins
 *    - Theme skins (schemaVersion 3): live /api/theme/skins -> local scale-os fallback -> existing bundled fallback
 *    - Extension fields (e.g. fenghuPersonas and future schemaVersion >= 3 blocks): local scale-os fallback -> existing bundled fallback
 *    - Binary QRs: /api/assets/wechat-group-qr, /api/assets/knowledge-planet-qr, /api/assets/wechat-public-qr
 * 2. Offline / timeout fallback: reads local `scale-os` directory (if available on build host)
 *    for pre-built `maple-portal-fallback.js` and `public/images/*` assets.
 * 3. Total-outage resilience: preserves existing bundled fallback files and exits 0 with warning,
 *    so master downtime NEVER blocks any subsite release.
 * 4. Single-copy overwrite: always overwrites the fixed latest filenames (zero versioned duplicates).
 *
 * Usage:
 *   node sync-master-bundle.mjs --data-dir=./docs/assets --qr-dir=./docs/assets [--json-out=./public/portal-data/master-snapshot.json] [--extra-qr-dir=./public/portal-data] [--master=https://hongmaple.top] [--timeout=10000] [--strict]
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const MASTER_ORIGINS = ['https://hongmaple.top', 'https://scale-os.hongmaple.top']
const DEFAULT_TIMEOUT_MS = 10000
const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE_FALLBACK_KEYS = new Set([
  'generatedAt',
  'schemaVersion',
  'sponsors',
  'works',
  'friends',
  'themeSkins',
  'announcements',
])

function parseArgs(argv) {
  const opts = {
    master: '',
    dataDir: '',
    qrDir: '',
    jsonOut: '',
    extraQrDirs: [],
    localMaster: '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    strict: false,
  }
  for (const arg of argv) {
    if (arg === '--strict') opts.strict = true
    else if (arg.startsWith('--master=')) opts.master = arg.slice(9).replace(/\/+$/, '')
    else if (arg.startsWith('--data-dir=')) opts.dataDir = arg.slice(11)
    else if (arg.startsWith('--qr-dir=')) opts.qrDir = arg.slice(9)
    else if (arg.startsWith('--json-out=')) opts.jsonOut = arg.slice(11)
    else if (arg.startsWith('--extra-qr-dir=')) opts.extraQrDirs.push(arg.slice(15))
    else if (arg.startsWith('--local-master=')) opts.localMaster = arg.slice(15)
    else if (arg.startsWith('--timeout=')) {
      const n = Number(arg.slice(10))
      if (Number.isFinite(n) && n >= 200) opts.timeoutMs = Math.floor(n)
    }
  }
  return opts
}

function getOrderedMasters(explicit) {
  if (!explicit) return [...MASTER_ORIGINS]
  return [...new Set([explicit, ...MASTER_ORIGINS])]
}

async function fetchWithTimeout(url, accept, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: accept ? { Accept: accept } : undefined,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res
  } finally {
    clearTimeout(timer)
  }
}

async function fetchJson(url, timeoutMs) {
  const res = await fetchWithTimeout(url, 'application/json', timeoutMs)
  return res.json()
}

async function fetchBuffer(url, timeoutMs) {
  const res = await fetchWithTimeout(url, 'image/*,*/*;q=0.8', timeoutMs)
  const ab = await res.arrayBuffer()
  const buf = Buffer.from(ab)
  if (buf.length < 512) throw new Error(`image too small (${buf.length}B)`)
  return buf
}

function validateSponsors(v) {
  return Boolean(v && typeof v === 'object' && Array.isArray(v.sponsors))
}

function validateWorks(v) {
  return Boolean(v && typeof v === 'object' && Array.isArray(v.works) && v.works.length > 0)
}

function validateFriends(v) {
  return Boolean(v && typeof v === 'object' && Array.isArray(v.friends) && v.friends.length > 0)
}

export function validateThemeSkins(v) {
  return Boolean(
    v &&
      typeof v === 'object' &&
      v.bootTable &&
      typeof v.bootTable === 'object' &&
      Array.isArray(v.bootTable.solar) &&
      v.packs &&
      typeof v.packs === 'object' &&
      Object.keys(v.packs).length > 0,
  )
}

export function validateFenghuPersonas(v) {
  return Boolean(
    v &&
      typeof v === 'object' &&
      v.siteToPersona &&
      typeof v.siteToPersona === 'object' &&
      v.personas &&
      typeof v.personas === 'object' &&
      Object.keys(v.personas).length > 0,
  )
}

export function normalizeThemeSkinsCandidate(raw) {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw.themeSkins || raw.data?.themeSkins || raw.data || raw
  return validateThemeSkins(candidate) ? candidate : null
}

export function resolveThemeSkins({ liveRaw = null, localMasterPayload = null, existingPayload = null, origin = '' } = {}) {
  const fromLive = normalizeThemeSkinsCandidate(liveRaw)
  if (fromLive) {
    return {
      themeSkins: fromLive,
      schemaVersion: Math.max(3, Number(liveRaw?.schemaVersion) || 3),
      source: origin ? `live@${origin}` : 'live',
    }
  }
  const fromLocalMaster = normalizeThemeSkinsCandidate(localMasterPayload)
  if (fromLocalMaster) {
    return {
      themeSkins: fromLocalMaster,
      schemaVersion: Math.max(3, Number(localMasterPayload?.schemaVersion) || 3),
      source: 'local-master-copy',
    }
  }
  const fromExisting = normalizeThemeSkinsCandidate(existingPayload)
  if (fromExisting) {
    return {
      themeSkins: fromExisting,
      schemaVersion: Math.max(3, Number(existingPayload?.schemaVersion) || 3),
      source: 'preserved-existing',
    }
  }
  return {
    themeSkins: null,
    schemaVersion: 2,
    source: 'none',
  }
}

export function resolveExtensionFields({ localMasterPayload = null, existingPayload = null } = {}) {
  const extensions = {}
  const sources = {}
  let maxSchemaVersion = 2

  const collectFrom = (payload, sourceLabel) => {
    if (!payload || typeof payload !== 'object') return
    const sv = Number(payload.schemaVersion)
    if (Number.isFinite(sv) && sv > maxSchemaVersion) maxSchemaVersion = sv
    for (const [key, val] of Object.entries(payload)) {
      if (CORE_FALLBACK_KEYS.has(key) || val == null) continue
      if (key === 'fenghuPersonas' && !validateFenghuPersonas(val)) continue
      if (!(key in extensions)) {
        extensions[key] = val
        sources[key] = sourceLabel
      }
    }
  }

  // Priority: local scale-os master copy -> existing bundled fallback
  collectFrom(localMasterPayload, 'local-master-copy')
  collectFrom(existingPayload, 'preserved-existing')

  const keys = Object.keys(extensions)
  return {
    extensions,
    sources,
    keys,
    schemaVersion: keys.length > 0 ? Math.max(3, maxSchemaVersion) : maxSchemaVersion,
  }
}

export function buildSyncedFallbackPayload({
  generatedAt = new Date().toISOString(),
  sponsors,
  works,
  friends,
  announcements,
  themeSkinsResult = null,
  extensionResult = null,
}) {
  const hasThemeSkins = Boolean(themeSkinsResult?.themeSkins)
  const extEntries = extensionResult?.extensions && typeof extensionResult.extensions === 'object'
    ? Object.entries(extensionResult.extensions).filter(([k, v]) => !CORE_FALLBACK_KEYS.has(k) && v != null)
    : []
  const schemaVersion = Math.max(
    hasThemeSkins ? Math.max(3, Number(themeSkinsResult.schemaVersion) || 3) : 2,
    extEntries.length > 0 ? Math.max(3, Number(extensionResult?.schemaVersion) || 3) : 2,
  )
  const payload = {
    generatedAt,
    schemaVersion,
    sponsors,
    works,
    friends,
  }
  if (hasThemeSkins) {
    payload.themeSkins = themeSkinsResult.themeSkins
  }
  for (const [key, val] of extEntries) {
    payload[key] = val
  }
  payload.announcements = announcements
  return payload
}

export function compactAnnouncementsPayload(raw) {
  const arr = raw?.data?.announcements || raw?.announcements || []
  if (!Array.isArray(arr)) return { data: { announcements: [], categoryCounts: {} } }
  const items = arr
    .filter((a) => a && typeof a.title === 'string' && a.title.trim())
    .map((a) => ({
      id: a.id || a.slug,
      slug: a.slug || a.id,
      title: a.title,
      category: a.category || 'release',
      priority: a.priority || 'normal',
      summary: a.summary || '',
      actionLabel: a.actionLabel ?? null,
      actionUrl: a.actionUrl ?? null,
      pinned: Boolean(a.pinned),
      publishedAt: a.publishedAt || '',
    }))
  return {
    data: {
      announcements: items,
      categoryCounts: raw?.data?.categoryCounts || {},
    },
  }
}

function detectLocalMaster(explicit) {
  const candidates = [
    explicit,
    path.resolve(HERE, '../..'),
    path.resolve(process.cwd(), '../scale-os'),
    path.resolve(process.cwd(), '../../scale-os'),
  ].filter(Boolean)
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'scripts/federation/maple-portal-fallback.js'))) return c
  }
  return null
}

export function extractFallbackJsonFromJs(jsPath) {
  try {
    const code = fs.readFileSync(jsPath, 'utf8')
    const sandbox = { window: {} }
    vm.runInNewContext(code, sandbox, { filename: jsPath })
    return sandbox.window.__MAPLE_PORTAL_FALLBACK__ || null
  } catch {
    return null
  }
}

export function renderFallbackJs(origin, payload) {
  const extraKeys = Object.keys(payload).filter(
    (k) => !['generatedAt', 'schemaVersion', 'sponsors', 'works', 'friends', 'announcements'].includes(k),
  )
  const fieldsLabel = extraKeys.length
    ? `sponsors + works + friends + ${extraKeys.join(' + ')} + compact public announcements`
    : 'sponsors + works + friends + compact public announcements'
  return `/* Auto-synced single-copy offline fallback from ${origin} (${payload.generatedAt}) */\n/* Shared data: ${fieldsLabel} */\nwindow.__MAPLE_PORTAL_FALLBACK__ = ${JSON.stringify(payload, null, 2)};\n`
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.dataDir && !opts.jsonOut) {
    console.error('[sync-master-bundle] Missing required --data-dir=<path> or --json-out=<path>')
    process.exit(1)
  }
  const masters = getOrderedMasters(opts.master)
  const dataDir = opts.dataDir ? path.resolve(process.cwd(), opts.dataDir) : null
  const qrDirs = [
    ...(opts.qrDir ? [path.resolve(process.cwd(), opts.qrDir)] : dataDir ? [dataDir] : []),
    ...opts.extraQrDirs.map((d) => path.resolve(process.cwd(), d)),
  ]
  const uniqueQrDirs = [...new Set(qrDirs)]
  const jsonOutPath = opts.jsonOut ? path.resolve(process.cwd(), opts.jsonOut) : null
  const localMaster = detectLocalMaster(opts.localMaster)

  if (dataDir) fs.mkdirSync(dataDir, { recursive: true })
  if (jsonOutPath) fs.mkdirSync(path.dirname(jsonOutPath), { recursive: true })
  for (const d of uniqueQrDirs) fs.mkdirSync(d, { recursive: true })

  const existingFallbackPath = dataDir ? path.join(dataDir, 'maple-portal-fallback.js') : null
  const existingPayload = existingFallbackPath && fs.existsSync(existingFallbackPath)
    ? extractFallbackJsonFromJs(existingFallbackPath)
    : null
  const localFallbackPath = localMaster && path.join(localMaster, 'scripts/federation/maple-portal-fallback.js')
  const localMasterPayload = localFallbackPath && fs.existsSync(localFallbackPath)
    ? extractFallbackJsonFromJs(localFallbackPath)
    : null

  const summary = {
    masters,
    activeMaster: null,
    data: 'preserved',
    themeSkins: 'preserved',
    extensions: {},
    jsonOut: jsonOutPath ? 'preserved' : 'disabled',
    dataClient: 'preserved',
    qrs: {},
    warnings: [],
  }

  // 1. Sync JSON fallback snapshot with dual-master failover (sponsors + works + friends + themeSkins + extensions + compact announcements)
  let resolvedPayload = null
  let lastLiveErr = null
  for (const origin of masters) {
    try {
      const [sponsors, works, friends, announcementsRaw, themeSkinsRaw] = await Promise.all([
        fetchJson(`${origin}/api/sponsors?surface=subsite`, opts.timeoutMs),
        fetchJson(`${origin}/api/works?group=all`, opts.timeoutMs),
        fetchJson(`${origin}/api/friends?category=all`, opts.timeoutMs),
        fetchJson(`${origin}/api/announcements`, opts.timeoutMs).catch(() => null),
        fetchJson(`${origin}/api/theme/skins`, Math.min(opts.timeoutMs, 4000)).catch(() => null),
      ])
      if (!validateSponsors(sponsors) || !validateWorks(works) || !validateFriends(friends)) {
        throw new Error(`schema validation failed on ${origin}`)
      }
      const announcements = compactAnnouncementsPayload(announcementsRaw)
      const themeSkinsResult = resolveThemeSkins({
        liveRaw: themeSkinsRaw,
        localMasterPayload,
        existingPayload,
        origin,
      })
      const extensionResult = resolveExtensionFields({
        localMasterPayload,
        existingPayload,
      })
      resolvedPayload = buildSyncedFallbackPayload({
        generatedAt: new Date().toISOString(),
        sponsors,
        works,
        friends,
        announcements,
        themeSkinsResult,
        extensionResult,
      })
      summary.activeMaster = origin
      summary.themeSkins = themeSkinsResult.source
      summary.extensions = extensionResult.sources
      if (dataDir) {
        const js = renderFallbackJs(origin, resolvedPayload)
        fs.writeFileSync(path.join(dataDir, 'maple-portal-fallback.js'), js, 'utf8')
      }
      summary.data = `live@${origin} (schema=v${resolvedPayload.schemaVersion}, works=${works.works.length}, sponsors=${sponsors.sponsors.length}, friends=${friends.friends.length}, announcements=${announcements.data.announcements.length}, themeSkins=${themeSkinsResult.source}${extensionResult.keys.length ? `, extensions=${extensionResult.keys.join(',')}` : ''})`
      break
    } catch (err) {
      lastLiveErr = err
      summary.warnings.push(`live JSON sync failed on ${origin}: ${err.message}`)
    }
  }

  if (!resolvedPayload) {
    if (localFallbackPath && fs.existsSync(localFallbackPath)) {
      if (dataDir) fs.copyFileSync(localFallbackPath, path.join(dataDir, 'maple-portal-fallback.js'))
      resolvedPayload = localMasterPayload || extractFallbackJsonFromJs(localFallbackPath)
      summary.data = 'local-master-copy'
      summary.themeSkins = normalizeThemeSkinsCandidate(resolvedPayload) ? 'local-master-copy' : 'none'
      summary.extensions = resolveExtensionFields({ localMasterPayload: resolvedPayload }).sources
    } else if (existingPayload) {
      resolvedPayload = existingPayload
      summary.themeSkins = normalizeThemeSkinsCandidate(resolvedPayload) ? 'preserved-existing' : 'none'
      summary.extensions = resolveExtensionFields({ existingPayload: resolvedPayload }).sources
    } else if (opts.strict && lastLiveErr) {
      throw lastLiveErr
    }
  }

  if (jsonOutPath && resolvedPayload) {
    fs.writeFileSync(jsonOutPath, JSON.stringify(resolvedPayload, null, 2) + '\n', 'utf8')
    summary.jsonOut = `written (works=${resolvedPayload.works?.works?.length ?? 0}, sponsors=${resolvedPayload.sponsors?.sponsors?.length ?? 0}, friends=${resolvedPayload.friends?.friends?.length ?? 0}, announcements=${resolvedPayload.announcements?.data?.announcements?.length ?? 0})`
  }

  // 2. Sync latest pure data client if local master exists
  const localClient = localMaster && path.join(localMaster, 'scripts/federation/maple-data-client.js')
  if (dataDir && localClient && fs.existsSync(localClient)) {
    fs.copyFileSync(localClient, path.join(dataDir, 'maple-data-client.js'))
    summary.dataClient = 'local-master-copy'
  }

  // 3. Sync all 3 QR images across dual-master origins (single latest copy overwritten in place)
  const orderedForQr = summary.activeMaster
    ? [...new Set([summary.activeMaster, ...masters])]
    : masters

  const QR_JOBS = [
    {
      key: 'wechat-group-qr',
      destName: 'wechat-group-qr.webp',
      liveUrls: orderedForQr.flatMap((o) => [`${o}/api/assets/wechat-group-qr`, `${o}/images/wechat-group-qr.webp`]),
      localRel: 'public/images/wechat-group-qr.webp',
    },
    {
      key: 'knowledge-planet-qr',
      destName: 'knowledge-planet-poster.webp',
      liveUrls: orderedForQr.flatMap((o) => [`${o}/api/assets/knowledge-planet-qr`, `${o}/images/knowledge-planet-poster.webp`]),
      localRel: 'public/images/knowledge-planet-poster.webp',
    },
    {
      key: 'wechat-public-qr',
      destName: 'wechat-public-qr.jpg',
      liveUrls: orderedForQr.flatMap((o) => [`${o}/api/assets/wechat-public-qr`, `${o}/images/wechat-qr.jpg`]),
      localRel: 'public/images/wechat-qr.jpg',
    },
  ]

  for (const job of QR_JOBS) {
    let buf = null
    let sourceLabel = ''
    for (const url of job.liveUrls) {
      try {
        buf = await fetchBuffer(url, opts.timeoutMs)
        sourceLabel = `live (${buf.length}B)`
        break
      } catch (err) {
        summary.warnings.push(`${job.key} (${url}): ${err.message}`)
      }
    }
    if (!buf) {
      const localImg = localMaster && path.join(localMaster, job.localRel)
      if (localImg && fs.existsSync(localImg)) {
        buf = fs.readFileSync(localImg)
        sourceLabel = 'local-master-copy'
      }
    }

    if (buf) {
      for (const dir of uniqueQrDirs) {
        fs.writeFileSync(path.join(dir, job.destName), buf)
      }
      summary.qrs[job.key] = sourceLabel
    } else {
      const anyExists = uniqueQrDirs.every((dir) => fs.existsSync(path.join(dir, job.destName)))
      summary.qrs[job.key] = anyExists ? 'preserved-existing' : 'missing'
      if (opts.strict && !anyExists) {
        throw new Error(`QR asset missing and unreachable: ${job.key}`)
      }
    }
  }

  console.log('[sync-master-bundle]', JSON.stringify(summary, null, 2))
}

function isDirectRun() {
  if (!process.argv[1]) return false
  try {
    return (
      fs.realpathSync(path.resolve(process.argv[1])).toLowerCase() ===
      fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase()
    )
  } catch {
    return false
  }
}

if (isDirectRun()) {
  main().catch((err) => {
    console.error('[sync-master-bundle] FAILED:', err.message)
    process.exit(1)
  })
}
