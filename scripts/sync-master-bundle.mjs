#!/usr/bin/env node
/**
 * Portable Subsite Release-Time Master Data & QR Asset Syncer (v2.7, Zero External Dependencies, Node >= 18)
 *
 * Designed to run automatically during every subsite's own release / deploy / build pipeline:
 * 1. Fetches latest live snapshot from Dual Master Origins with automatic failover
 *    (`https://hongmaple.top` <-> `https://scale-os.hongmaple.top`):
 *    - JSON: /api/sponsors?surface=subsite, /api/works, /api/friends, /api/announcements
 *    - Binary QRs: /api/assets/wechat-group-qr, /api/assets/knowledge-planet-qr, /api/assets/wechat-public-qr
 * 2. Offline / timeout fallback: reads sibling local `scale-os` directory (if available on build host)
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

const MASTER_ORIGINS = ['https://hongmaple.top', 'https://scale-os.hongmaple.top']
const DEFAULT_TIMEOUT_MS = 10000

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

function compactAnnouncementsPayload(raw) {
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
    path.resolve(process.cwd(), '../scale-os'),
    path.resolve(process.cwd(), '../../scale-os'),
  ].filter(Boolean)
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'scripts/federation/maple-portal-fallback.js'))) return c
  }
  return null
}

function extractFallbackJsonFromJs(jsPath) {
  try {
    const code = fs.readFileSync(jsPath, 'utf8')
    const sandbox = { window: {} }
    vm.runInNewContext(code, sandbox, { filename: jsPath })
    return sandbox.window.__MAPLE_PORTAL_FALLBACK__ || null
  } catch {
    return null
  }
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

  const summary = {
    masters,
    activeMaster: null,
    data: 'preserved',
    jsonOut: jsonOutPath ? 'preserved' : 'disabled',
    dataClient: 'preserved',
    qrs: {},
    warnings: [],
  }

  // 1. Sync JSON fallback snapshot with dual-master failover (sponsors + works + friends + compact announcements)
  let resolvedPayload = null
  let lastLiveErr = null
  for (const origin of masters) {
    try {
      const [sponsors, works, friends, announcementsRaw] = await Promise.all([
        fetchJson(`${origin}/api/sponsors?surface=subsite`, opts.timeoutMs),
        fetchJson(`${origin}/api/works?group=all`, opts.timeoutMs),
        fetchJson(`${origin}/api/friends?category=all`, opts.timeoutMs),
        fetchJson(`${origin}/api/announcements`, opts.timeoutMs).catch(() => null),
      ])
      if (!validateSponsors(sponsors) || !validateWorks(works) || !validateFriends(friends)) {
        throw new Error(`schema validation failed on ${origin}`)
      }
      const announcements = compactAnnouncementsPayload(announcementsRaw)
      resolvedPayload = {
        generatedAt: new Date().toISOString(),
        schemaVersion: 2,
        sponsors,
        works,
        friends,
        announcements,
      }
      summary.activeMaster = origin
      if (dataDir) {
        const js = `/* Auto-synced single-copy offline fallback from ${origin} (${resolvedPayload.generatedAt}) */\n/* Shared data: sponsors + works + friends + compact public announcements */\nwindow.__MAPLE_PORTAL_FALLBACK__ = ${JSON.stringify(resolvedPayload, null, 2)};\n`
        fs.writeFileSync(path.join(dataDir, 'maple-portal-fallback.js'), js, 'utf8')
      }
      summary.data = `live@${origin} (works=${works.works.length}, sponsors=${sponsors.sponsors.length}, friends=${friends.friends.length}, announcements=${announcements.data.announcements.length})`
      break
    } catch (err) {
      lastLiveErr = err
      summary.warnings.push(`live JSON sync failed on ${origin}: ${err.message}`)
    }
  }

  if (!resolvedPayload) {
    const localFallback = localMaster && path.join(localMaster, 'scripts/federation/maple-portal-fallback.js')
    if (localFallback && fs.existsSync(localFallback)) {
      if (dataDir) fs.copyFileSync(localFallback, path.join(dataDir, 'maple-portal-fallback.js'))
      resolvedPayload = extractFallbackJsonFromJs(localFallback)
      summary.data = 'local-master-copy'
    } else if (dataDir && fs.existsSync(path.join(dataDir, 'maple-portal-fallback.js'))) {
      resolvedPayload = extractFallbackJsonFromJs(path.join(dataDir, 'maple-portal-fallback.js'))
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

main().catch((err) => {
  console.error('[sync-master-bundle] FAILED:', err.message)
  process.exit(1)
})
