// SCALE Engine — Real Multi-Source Search Capability & Unified Search Router
// Provides Context7 docs lookup, Exa neural search, Tavily/DuckDuckGo web search,
// SSRF-guarded HTTPS fetch with HTML-to-text extraction, and disk-cached intent routing.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { IEventBus } from '../core/eventBus.js'
import type {
  CapabilityConfig,
  CapabilityResult,
  ExaSearchResult,
  IExaCapability,
  ISearchCapability,
  SearchResult,
} from './types.js'

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export type SearchIntent = 'library-docs' | 'code-research' | 'general-web'

export type SearchSourceProvider = 'context7' | 'exa' | 'tavily' | 'duckduckgo'

export interface UrlSafetyOptions {
  allowLocal?: boolean
  allowHttp?: boolean
}

export interface UrlSafetyResult {
  safe: boolean
  normalizedUrl?: string
  reason?: string
}

export interface WebSearchOptions {
  tavilyApiKey?: string
  exaApiKey?: string
  tavilyBaseUrl?: string
  exaBaseUrl?: string
  duckDuckGoBaseUrl?: string
  duckDuckGoInstantUrl?: string
  fetchImpl?: FetchLike
  timeoutMs?: number
  allowLocal?: boolean
  maxFetchBytes?: number
  preferredProvider?: 'auto' | 'tavily' | 'exa' | 'duckduckgo'
}

export interface Context7SearchOptions {
  baseUrl?: string
  apiKey?: string
  fetchImpl?: FetchLike
  timeoutMs?: number
  allowLocal?: boolean
  maxBytes?: number
}

export interface ExaCapabilityOptions {
  baseUrl?: string
  fetchImpl?: FetchLike
  timeoutMs?: number
  allowLocal?: boolean
}

export interface SearchCitation {
  id: string
  title: string
  url: string
  provider: SearchSourceProvider
  retrievedAt: string
  domain: string
}

export interface RoutedSearchResult extends SearchResult {
  provider: SearchSourceProvider
  citation: SearchCitation
}

export interface UnifiedSearchResult {
  query: string
  intent: SearchIntent
  providersTried: SearchSourceProvider[]
  providerUsed?: SearchSourceProvider
  cached: boolean
  cacheKey: string
  results: RoutedSearchResult[]
  citations: SearchCitation[]
  warnings: string[]
  durationMs: number
}

export interface UnifiedSearchRouterOptions {
  eventBus?: IEventBus
  projectDir?: string
  scaleDir?: string
  cacheTtlMs?: number
  enableDiskCache?: boolean
  now?: () => number
  fetchImpl?: FetchLike
  allowLocal?: boolean
  timeoutMs?: number
  defaultLimit?: number
  tavilyApiKey?: string
  exaApiKey?: string
  context7ApiKey?: string
  context7BaseUrl?: string
  exaBaseUrl?: string
  tavilyBaseUrl?: string
  duckDuckGoBaseUrl?: string
  duckDuckGoInstantUrl?: string
  context7?: Context7SearchCapability
  exa?: ExaCapability
  webSearch?: WebSearchCapability
}

export interface UnifiedSearchQueryOptions {
  limit?: number
  intent?: SearchIntent
  providers?: SearchSourceProvider[]
  bypassCache?: boolean
  library?: string
  topic?: string
}

interface SearchCacheEntry {
  version: 1
  cacheKey: string
  query: string
  intent: SearchIntent
  cachedAt: number
  expiresAt: number
  providersTried: SearchSourceProvider[]
  providerUsed?: SearchSourceProvider
  results: RoutedSearchResult[]
  citations: SearchCitation[]
}

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_FETCH_BYTES = 256 * 1024
const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000
const MAX_REDIRECTS = 3

const DEFAULT_CONTEXT7_BASE_URL = 'https://context7.com/api/v1'
const DEFAULT_EXA_BASE_URL = 'https://api.exa.ai'
const DEFAULT_TAVILY_BASE_URL = 'https://api.tavily.com'
const DEFAULT_DDG_HTML_URL = 'https://html.duckduckgo.com'
const DEFAULT_DDG_INSTANT_URL = 'https://api.duckduckgo.com'

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
])

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
])

const KNOWN_LIBRARIES = new Set([
  'react', 'vue', 'svelte', 'angular', 'nextjs', 'next.js', 'nuxt', 'astro', 'remix',
  'hono', 'express', 'fastify', 'koa', 'nestjs', 'django', 'flask', 'fastapi',
  'vitest', 'jest', 'playwright', 'cypress', 'mocha', 'pytest',
  'typescript', 'zod', 'prisma', 'drizzle', 'typeorm', 'sequelize', 'mongoose', 'sqlalchemy',
  'tailwind', 'tailwindcss', 'vite', 'webpack', 'esbuild', 'rollup', 'biome', 'eslint',
  'pytorch', 'tensorflow', 'numpy', 'pandas', 'scipy', 'pydantic',
  'tokio', 'serde', 'axum', 'actix', 'clap', 'gin', 'fiber', 'cobra',
  'langchain', 'llamaindex', 'mcp', 'better-sqlite3', 'execa', 'citty', 'pino', 'echarts',
])

export function validateSearchUrl(rawUrl: string, options: UrlSafetyOptions = {}): UrlSafetyResult {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { safe: false, reason: 'URL is empty' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { safe: false, reason: `Malformed URL: ${trimmed}` }
  }

  const protocol = parsed.protocol.toLowerCase()
  if (protocol === 'file:') {
    return { safe: false, reason: 'file:// URLs are forbidden' }
  }

  const allowHttp = options.allowHttp === true || options.allowLocal === true
  if (protocol !== 'https:' && !(protocol === 'http:' && allowHttp)) {
    return {
      safe: false,
      reason: `Unsupported or insecure protocol "${protocol}" (only https:// is allowed by default)`,
    }
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Embedded URL credentials are forbidden' }
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (!rawHost) {
    return { safe: false, reason: 'URL hostname is missing' }
  }

  if (!options.allowLocal) {
    const localReason = checkRestrictedHost(rawHost)
    if (localReason) {
      return { safe: false, reason: localReason }
    }
  }

  return { safe: true, normalizedUrl: parsed.toString() }
}

function checkRestrictedHost(rawHost: string): string | null {
  const host = rawHost.startsWith('[') && rawHost.endsWith(']')
    ? rawHost.slice(1, -1)
    : rawHost

  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return `Host "${host}" is a loopback or local/internal address`
  }

  if (isRestrictedIpv4(host)) {
    return `IPv4 address "${host}" is loopback, private, link-local, or reserved`
  }

  if (host.includes(':') && isRestrictedIpv6(host)) {
    return `IPv6 address "${host}" is loopback, private, link-local, or mapped internal`
  }

  return null
}

function isRestrictedIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!match) return false
  const octets = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ]
  if (octets.some(octet => Number.isNaN(octet) || octet < 0 || octet > 255)) return false
  const [a, b] = octets
  if (a === 0) return true                              // 0.0.0.0/8
  if (a === 10) return true                             // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true     // 100.64.0.0/10 CGNAT
  if (a === 127) return true                            // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true               // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true      // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true               // 192.168.0.0/16 private
  if (a === 192 && b === 0 && octets[2] === 0) return true
  if (a === 198 && (b === 18 || b === 19)) return true  // benchmark network
  if (a >= 224) return true                             // multicast & reserved
  return false
}

function isRestrictedIpv6(host: string): boolean {
  const normalized = host.toLowerCase().split('%')[0]
  if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1' || normalized === '0:0:0:0:0:0:0:0') {
    return true
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true // fc00::/7 unique local
  }
  if (/^fe[89ab]/.test(normalized)) {
    return true // fe80::/10 link-local
  }
  if (normalized.startsWith('ff')) {
    return true // multicast
  }
  // IPv4-mapped IPv6: ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (normalized.startsWith('::ffff:')) {
    const tail = normalized.slice('::ffff:'.length)
    if (isRestrictedIpv4(tail)) return true
    const hexParts = tail.split(':')
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16)
      const lo = parseInt(hexParts[1], 16)
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
        if (isRestrictedIpv4(ipv4)) return true
      }
    }
  }
  return false
}

export function htmlToText(html: string): string {
  if (!html) return ''
  let text = html
  text = text.replace(/<!--[\s\S]*?-->/g, ' ')
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  text = text.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
  text = text.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
  text = text.replace(/<(?:br|hr)\s*\/?>/gi, '\n')
  text = text.replace(/<\/(?:p|div|li|tr|h[1-6]|section|article|header|footer|main|blockquote|pre)>/gi, '\n')
  text = text.replace(/<[^>]+>/g, ' ')
  text = decodeHtmlEntities(text)
  return text
    .split(/\r?\n/)
    .map(line => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim()
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number(dec)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
}

export function normalizeUrlForDedupe(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim())
    parsed.hash = ''
    const host = parsed.hostname.toLowerCase()
    const protocol = parsed.protocol.toLowerCase()
    const port =
      (protocol === 'https:' && parsed.port === '443') ||
      (protocol === 'http:' && parsed.port === '80')
        ? ''
        : parsed.port

    const keptParams: Array<[string, string]> = []
    parsed.searchParams.forEach((value, key) => {
      if (!TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        keptParams.push([key, value])
      }
    })
    keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
    const queryStr = keptParams.length > 0
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : ''

    let pathname = parsed.pathname || '/'
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1)
    }

    return `${protocol}//${host}${port ? `:${port}` : ''}${pathname}${queryStr}`
  } catch {
    return rawUrl.trim().toLowerCase()
  }
}

export function classifySearchIntent(query: string): SearchIntent {
  const trimmed = query.trim()
  const lower = trimmed.toLowerCase()
  if (!trimmed) return 'general-web'

  const hasDocKeyword = /\b(docs?|documentation|api reference|reference|sdk|manual|changelog|migration guide|cheatsheet|hook|middleware|usage|syntax|install|configuration|config|how to use)\b/i.test(lower)
  const hasScopedPackage = /@[a-z0-9-]+\/[a-z0-9._-]+/i.test(trimmed)
  const hasResearchKeyword = /\b(github|repo|repository|source code|implementation|architecture|benchmark|paper|arxiv|algorithm|pagerank|ast|compiler|tree-sitter|codebase|pull request|stack trace|error code|cve|vulnerability|rfc|spec|comparison|vs\.?)\b/i.test(lower)
  const hasCodeToken = /\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b[A-Z][a-z]+[A-Z][A-Za-z0-9]*\b|\b[a-z]+_[a-z0-9_]+\b|::|\(\)|\bERR_[A-Z0-9_]+\b|\bTS\d{4}\b/.test(trimmed)

  const words = lower.split(/[^a-z0-9.@/-]+/).filter(Boolean)
  const mentionsKnownLibrary = words.some(word => KNOWN_LIBRARIES.has(word))

  if (hasDocKeyword || (hasScopedPackage && !hasResearchKeyword)) {
    return 'library-docs'
  }
  if (hasResearchKeyword || (hasCodeToken && !mentionsKnownLibrary)) {
    return 'code-research'
  }
  if (mentionsKnownLibrary) {
    return 'library-docs'
  }
  return 'general-web'
}

async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> {
  const limit = Math.max(1, Math.floor(maxBytes))
  const body = response.body
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    let truncated = false
    try {
      while (true) {
        const next = await reader.read()
        if (next.done) break
        const chunk = next.value
        if (!chunk || chunk.byteLength === 0) continue
        if (totalBytes + chunk.byteLength > limit) {
          const remaining = limit - totalBytes
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining))
            totalBytes += remaining
          }
          truncated = true
          await reader.cancel().catch(() => {})
          break
        }
        chunks.push(chunk)
        totalBytes += chunk.byteLength
      }
    } finally {
      reader.releaseLock()
    }
    const merged = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { text: new TextDecoder('utf-8', { fatal: false }).decode(merged), truncated }
  }

  const fullText = await response.text()
  const encoded = Buffer.from(fullText, 'utf-8')
  if (encoded.byteLength <= limit) {
    return { text: fullText, truncated: false }
  }
  return {
    text: encoded.subarray(0, limit).toString('utf-8'),
    truncated: true,
  }
}

async function safeFetchWithRedirects(
  fetchImpl: FetchLike,
  rawUrl: string,
  init: RequestInit,
  options: { allowLocal?: boolean; allowHttp?: boolean; timeoutMs?: number } = {},
): Promise<{ ok: true; response: Response; finalUrl: string } | { ok: false; error: string }> {
  let currentUrl = rawUrl
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const check = validateSearchUrl(currentUrl, {
      allowLocal: options.allowLocal,
      allowHttp: options.allowHttp,
    })
    if (!check.safe || !check.normalizedUrl) {
      return { ok: false, error: `Blocked unsafe URL: ${check.reason ?? 'invalid URL'}` }
    }

    const requestInit: RequestInit = {
      ...init,
      redirect: 'manual',
      signal: init.signal ?? (typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined),
    }

    let response: Response
    try {
      response = await fetchImpl(check.normalizedUrl, requestInit)
    } catch (error) {
      return {
        ok: false,
        error: `Network request failed for ${check.normalizedUrl}: ${error instanceof Error ? error.message : String(error)}`,
      }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) {
        return { ok: true, response, finalUrl: check.normalizedUrl }
      }
      if (hop === MAX_REDIRECTS) {
        return { ok: false, error: `Too many redirects (>${MAX_REDIRECTS}) while fetching ${rawUrl}` }
      }
      try {
        currentUrl = new URL(location, check.normalizedUrl).toString()
      } catch {
        return { ok: false, error: `Invalid redirect location: ${location}` }
      }
      continue
    }

    return { ok: true, response, finalUrl: check.normalizedUrl }
  }

  return { ok: false, error: `Failed to fetch ${rawUrl}` }
}

function getDefaultFetch(): FetchLike {
  return (input: string | URL, init?: RequestInit) => globalThis.fetch(input, init)
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

function inferLibraryAndTopic(query: string, explicitLibrary?: string, explicitTopic?: string): { library: string; topic: string } {
  const trimmed = query.trim()
  if (explicitLibrary?.trim()) {
    return {
      library: explicitLibrary.trim(),
      topic: explicitTopic?.trim() || trimmed,
    }
  }

  const scopedMatch = trimmed.match(/@[a-z0-9-]+\/[a-z0-9._-]+/i)
  if (scopedMatch) {
    const library = scopedMatch[0]
    const topic = explicitTopic?.trim() || trimmed.replace(library, '').trim() || library
    return { library, topic }
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean)
  const known = tokens.find(token => KNOWN_LIBRARIES.has(token.toLowerCase()))
  if (known) {
    const topic = explicitTopic?.trim() || tokens.filter(token => token !== known).join(' ').trim() || trimmed
    return { library: known, topic }
  }

  const stopWords = new Set(['how', 'to', 'use', 'docs', 'documentation', 'api', 'reference', 'guide', 'in', 'for', 'the', 'of', 'with'])
  const firstMeaningful = tokens.find(token => !stopWords.has(token.toLowerCase())) ?? tokens[0] ?? trimmed
  const remaining = tokens.filter(token => token !== firstMeaningful).join(' ').trim()
  return {
    library: firstMeaningful,
    topic: explicitTopic?.trim() || remaining || trimmed,
  }
}

export class Context7SearchCapability implements ISearchCapability {
  readonly name = 'context7-search'
  readonly category = 'search' as const
  private baseUrl: string
  private apiKey?: string
  private fetchImpl: FetchLike
  private timeoutMs: number
  private allowLocal: boolean
  private maxBytes: number

  constructor(options: Context7SearchOptions = {}) {
    this.baseUrl = stripTrailingSlash(options.baseUrl ?? DEFAULT_CONTEXT7_BASE_URL)
    this.apiKey = options.apiKey ?? process.env.CONTEXT7_API_KEY
    this.fetchImpl = options.fetchImpl ?? getDefaultFetch()
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.allowLocal = options.allowLocal ?? false
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_FETCH_BYTES
  }

  isAvailable(): boolean {
    return true
  }

  async initialize(): Promise<boolean> {
    return true
  }

  async shutdown(): Promise<void> {}

  async search(
    query: string,
    options?: { limit?: number; library?: string; topic?: string },
  ): Promise<CapabilityResult<SearchResult[]>> {
    const start = Date.now()
    const trimmed = query.trim()
    if (!trimmed) {
      return { success: false, error: 'Search query must not be empty', durationMs: Date.now() - start }
    }

    const limit = Math.max(1, options?.limit ?? 5)
    const { library, topic } = inferLibraryAndTopic(trimmed, options?.library, options?.topic)
    const headers: Record<string, string> = {
      accept: 'application/json, text/plain;q=0.9',
      'user-agent': 'scale-engine/search-router',
    }
    if (this.apiKey?.trim()) {
      headers.authorization = `Bearer ${this.apiKey.trim()}`
    }

    // Step 1: Resolve library ID from Context7 search endpoint
    const resolveUrl = `${this.baseUrl}/search?query=${encodeURIComponent(library)}`
    const resolveFetch = await safeFetchWithRedirects(
      this.fetchImpl,
      resolveUrl,
      { method: 'GET', headers },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )
    if (!resolveFetch.ok) {
      return { success: false, error: `Context7 unreachable: ${resolveFetch.error}`, durationMs: Date.now() - start }
    }
    if (!resolveFetch.response.ok) {
      return {
        success: false,
        error: `Context7 library resolve failed with HTTP ${resolveFetch.response.status}`,
        durationMs: Date.now() - start,
      }
    }

    const resolvedRaw = await readBoundedResponseText(resolveFetch.response, this.maxBytes)
    let resolvedEntries: Array<{ id?: string; title?: string; name?: string; description?: string; url?: string; trustScore?: number }> = []
    try {
      const parsed = JSON.parse(resolvedRaw.text) as unknown
      if (Array.isArray(parsed)) {
        resolvedEntries = parsed as typeof resolvedEntries
      } else if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>
        if (Array.isArray(record.results)) {
          resolvedEntries = record.results as typeof resolvedEntries
        } else if (Array.isArray(record.libraries)) {
          resolvedEntries = record.libraries as typeof resolvedEntries
        }
      }
    } catch {
      return {
        success: false,
        error: 'Context7 library resolve returned invalid JSON',
        durationMs: Date.now() - start,
      }
    }

    const bestLibrary = resolvedEntries.find(item => typeof item.id === 'string' && item.id.trim().length > 0)
    if (!bestLibrary?.id) {
      return {
        success: true,
        data: [],
        durationMs: Date.now() - start,
      }
    }

    const cleanLibId = bestLibrary.id.replace(/^\/+/, '')
    const libTitle = String(bestLibrary.title ?? bestLibrary.name ?? cleanLibId)
    const canonicalDocUrl = bestLibrary.url || `https://context7.com/${cleanLibId}`

    // Step 2: Query docs for the resolved library
    const docsUrl = `${this.baseUrl}/${cleanLibId}?type=txt&topic=${encodeURIComponent(topic)}&tokens=5000`
    const docsFetch = await safeFetchWithRedirects(
      this.fetchImpl,
      docsUrl,
      { method: 'GET', headers },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )
    if (!docsFetch.ok) {
      return { success: false, error: `Context7 docs query failed: ${docsFetch.error}`, durationMs: Date.now() - start }
    }
    if (!docsFetch.response.ok) {
      return {
        success: false,
        error: `Context7 docs query failed with HTTP ${docsFetch.response.status}`,
        durationMs: Date.now() - start,
      }
    }

    const contentType = (docsFetch.response.headers.get('content-type') ?? '').toLowerCase()
    const docsBody = await readBoundedResponseText(docsFetch.response, this.maxBytes)
    const results: SearchResult[] = []

    if (contentType.includes('application/json') || docsBody.text.trim().startsWith('{') || docsBody.text.trim().startsWith('[')) {
      try {
        const parsedDocs = JSON.parse(docsBody.text) as unknown
        const items = extractContext7DocItems(parsedDocs)
        for (let i = 0; i < items.length && results.length < limit; i += 1) {
          const item = items[i]
          results.push({
            title: item.title || `${libTitle} — ${topic}`,
            url: item.url || canonicalDocUrl,
            snippet: item.snippet.slice(0, 1200),
            relevance: Math.max(0.5, Number((0.95 - i * 0.05).toFixed(2))),
          })
        }
      } catch {
        // Treat as plain text below
      }
    }

    if (results.length === 0) {
      const cleanedText = contentType.includes('text/html') ? htmlToText(docsBody.text) : docsBody.text.trim()
      if (cleanedText) {
        const sections = splitDocSections(cleanedText, limit)
        for (let i = 0; i < sections.length; i += 1) {
          const section = sections[i]
          results.push({
            title: section.heading ? `${libTitle}: ${section.heading}` : `${libTitle} (${topic})`,
            url: canonicalDocUrl,
            snippet: section.body.slice(0, 1200),
            relevance: Math.max(0.55, Number((0.95 - i * 0.05).toFixed(2))),
          })
        }
      } else if (bestLibrary.description) {
        results.push({
          title: libTitle,
          url: canonicalDocUrl,
          snippet: bestLibrary.description,
          relevance: 0.75,
        })
      }
    }

    return {
      success: true,
      data: results.slice(0, limit),
      durationMs: Date.now() - start,
    }
  }

  async fetch(url: string): Promise<CapabilityResult<{ content: string }>> {
    const start = Date.now()
    const fetched = await safeFetchWithRedirects(
      this.fetchImpl,
      url,
      {
        method: 'GET',
        headers: {
          accept: 'text/plain, text/markdown, text/html, application/json;q=0.9',
          'user-agent': 'scale-engine/search-router',
        },
      },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )
    if (!fetched.ok) {
      return { success: false, error: fetched.error, durationMs: Date.now() - start }
    }
    if (!fetched.response.ok) {
      return {
        success: false,
        error: `HTTP ${fetched.response.status} while fetching ${fetched.finalUrl}`,
        durationMs: Date.now() - start,
      }
    }

    const contentType = (fetched.response.headers.get('content-type') ?? '').toLowerCase()
    const { text } = await readBoundedResponseText(fetched.response, this.maxBytes)
    const content = contentType.includes('text/html') || /<html[\s>]|<body[\s>]|<script[\s>]/i.test(text)
      ? htmlToText(text)
      : text.trim()
    return {
      success: true,
      data: { content },
      durationMs: Date.now() - start,
    }
  }
}

function extractContext7DocItems(parsed: unknown): Array<{ title: string; url?: string; snippet: string }> {
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? Array.isArray((parsed as Record<string, unknown>).results)
        ? ((parsed as Record<string, unknown>).results as unknown[])
        : Array.isArray((parsed as Record<string, unknown>).snippets)
          ? ((parsed as Record<string, unknown>).snippets as unknown[])
          : Array.isArray((parsed as Record<string, unknown>).docs)
            ? ((parsed as Record<string, unknown>).docs as unknown[])
            : []
      : []

  const items: Array<{ title: string; url?: string; snippet: string }> = []
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const snippet = String(rec.content ?? rec.snippet ?? rec.text ?? rec.description ?? '').trim()
    if (!snippet) continue
    items.push({
      title: String(rec.title ?? rec.heading ?? rec.name ?? '').trim(),
      url: typeof rec.url === 'string' && rec.url.trim() ? rec.url.trim() : undefined,
      snippet,
    })
  }
  return items
}

function splitDocSections(text: string, maxSections: number): Array<{ heading?: string; body: string }> {
  const lines = text.split(/\r?\n/)
  const sections: Array<{ heading?: string; body: string }> = []
  let currentHeading: string | undefined
  let currentBody: string[] = []

  const flush = () => {
    const body = currentBody.join('\n').trim()
    if (body) {
      sections.push({ heading: currentHeading, body })
    }
    currentBody = []
  }

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,3}\s+(.+)$/)
    if (headingMatch) {
      flush()
      currentHeading = headingMatch[1].trim()
      continue
    }
    currentBody.push(line)
  }
  flush()

  if (sections.length === 0) {
    return [{ body: text }]
  }
  return sections.slice(0, maxSections)
}

export class ExaCapability implements IExaCapability {
  readonly name = 'exa-search'
  readonly category = 'exa' as const
  private eventBus?: IEventBus
  private apiKey?: string
  private baseUrl: string
  private fetchImpl: FetchLike
  private timeoutMs: number
  private allowLocal: boolean

  constructor(eventBus?: IEventBus, apiKey?: string, options: ExaCapabilityOptions = {}) {
    this.eventBus = eventBus
    this.apiKey = apiKey
    this.baseUrl = stripTrailingSlash(options.baseUrl ?? DEFAULT_EXA_BASE_URL)
    this.fetchImpl = options.fetchImpl ?? getDefaultFetch()
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.allowLocal = options.allowLocal ?? false
  }

  isAvailable(): boolean {
    return Boolean(this.apiKey?.trim())
  }

  async initialize(): Promise<boolean> {
    return this.isAvailable()
  }

  async shutdown(): Promise<void> {}

  async webSearch(
    query: string,
    options?: { numResults?: number; category?: string },
  ): Promise<CapabilityResult<ExaSearchResult[]>> {
    const start = Date.now()
    const apiKey = this.apiKey?.trim()
    if (!apiKey) {
      return {
        success: false,
        error: 'Exa API key not configured. Set EXA_API_KEY in environment or capability configuration.',
        durationMs: Date.now() - start,
      }
    }

    const trimmed = query.trim()
    if (!trimmed) {
      return { success: false, error: 'Exa search query must not be empty', durationMs: Date.now() - start }
    }

    const endpoint = `${this.baseUrl}/search`
    const payload: Record<string, unknown> = {
      query: trimmed,
      numResults: Math.max(1, options?.numResults ?? 5),
      type: 'auto',
      contents: {
        text: { maxCharacters: 1200 },
        highlights: { numSentences: 3 },
      },
    }
    if (options?.category) {
      payload.category = options.category
    }

    const fetched = await safeFetchWithRedirects(
      this.fetchImpl,
      endpoint,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify(payload),
      },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )
    if (!fetched.ok) {
      return { success: false, error: `Exa search failed: ${fetched.error}`, durationMs: Date.now() - start }
    }
    if (!fetched.response.ok) {
      const errBody = await readBoundedResponseText(fetched.response, 4096)
      return {
        success: false,
        error: `Exa API returned HTTP ${fetched.response.status}${errBody.text ? `: ${errBody.text.slice(0, 200)}` : ''}`,
        durationMs: Date.now() - start,
      }
    }

    const raw = await readBoundedResponseText(fetched.response, DEFAULT_MAX_FETCH_BYTES)
    try {
      const parsed = JSON.parse(raw.text) as {
        results?: Array<{
          title?: string
          url?: string
          text?: string
          summary?: string
          highlights?: string[]
          publishedDate?: string
          author?: string
        }>
      }
      const results: ExaSearchResult[] = (parsed.results ?? [])
        .filter(item => typeof item.url === 'string' && item.url.trim().length > 0)
        .map(item => {
          const highlightSnippet = Array.isArray(item.highlights) ? item.highlights.join(' ').trim() : ''
          const snippet = (highlightSnippet || item.summary || item.text || '').trim().slice(0, 1200)
          return {
            title: (item.title ?? item.url ?? '').trim(),
            url: item.url!.trim(),
            snippet,
            publishedDate: item.publishedDate,
            author: item.author,
          }
        })
      return {
        success: true,
        data: results,
        durationMs: Date.now() - start,
      }
    } catch {
      return {
        success: false,
        error: 'Exa API returned invalid JSON',
        durationMs: Date.now() - start,
      }
    }
  }

  async getCodeContext(query: string, options?: { tokensNum?: number }): Promise<CapabilityResult<string>> {
    const start = Date.now()
    const apiKey = this.apiKey?.trim()
    if (!apiKey) {
      return {
        success: false,
        error: 'Exa API key not configured. Set EXA_API_KEY in environment or capability configuration.',
        durationMs: Date.now() - start,
      }
    }

    const tokensNum = Math.max(200, options?.tokensNum ?? 3000)
    const maxChars = tokensNum * 4
    const searchRes = await this.webSearch(query, { numResults: 5, category: 'github' })
    if (!searchRes.success || !searchRes.data) {
      return {
        success: false,
        error: searchRes.error ?? 'Failed to fetch Exa code context',
        durationMs: Date.now() - start,
      }
    }

    const blocks = searchRes.data.map(
      (item, index) => `[${index + 1}] ${item.title}\nURL: ${item.url}\n${item.snippet}`,
    )
    const combined = blocks.join('\n\n').slice(0, maxChars)
    return {
      success: true,
      data: combined,
      durationMs: Date.now() - start,
    }
  }
}

export class WebSearchCapability implements ISearchCapability {
  readonly name = 'websearch'
  readonly category = 'search' as const
  private eventBus?: IEventBus
  private config: CapabilityConfig['search']
  private options: WebSearchOptions
  private fetchImpl: FetchLike
  private timeoutMs: number
  private allowLocal: boolean
  private maxFetchBytes: number

  constructor(
    eventBus: IEventBus | undefined,
    config: CapabilityConfig['search'],
    options: WebSearchOptions = {},
  ) {
    this.eventBus = eventBus
    this.config = config
    this.options = options
    this.fetchImpl = options.fetchImpl ?? getDefaultFetch()
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.allowLocal = options.allowLocal ?? false
    this.maxFetchBytes = options.maxFetchBytes ?? DEFAULT_MAX_FETCH_BYTES
  }

  isAvailable(): boolean {
    return this.config.enabled !== false
  }

  async initialize(): Promise<boolean> {
    return this.isAvailable()
  }

  async shutdown(): Promise<void> {}

  private resolveTavilyKey(): string | undefined {
    const key = this.options.tavilyApiKey ?? process.env.TAVILY_API_KEY
    return key?.trim() || undefined
  }

  private resolveExaKey(): string | undefined {
    const key = this.options.exaApiKey ?? process.env.EXA_API_KEY
    return key?.trim() || undefined
  }

  async search(
    query: string,
    options?: { limit?: number; provider?: 'auto' | 'tavily' | 'exa' | 'duckduckgo' },
  ): Promise<CapabilityResult<SearchResult[]>> {
    const start = Date.now()
    const trimmed = query.trim()
    if (!trimmed) {
      return { success: false, error: 'Search query must not be empty', durationMs: Date.now() - start }
    }

    const limit = Math.max(1, options?.limit ?? this.config.defaultLimit ?? 10)
    const preferred = options?.provider ?? this.options.preferredProvider ?? 'auto'

    const providerOrder: Array<'tavily' | 'exa' | 'duckduckgo'> = []
    if (preferred === 'tavily') {
      providerOrder.push('tavily')
    } else if (preferred === 'exa') {
      providerOrder.push('exa')
    } else if (preferred === 'duckduckgo') {
      providerOrder.push('duckduckgo')
    } else {
      if (this.resolveTavilyKey()) providerOrder.push('tavily')
      if (this.resolveExaKey()) providerOrder.push('exa')
      providerOrder.push('duckduckgo')
    }

    const errors: string[] = []
    for (const provider of providerOrder) {
      const attempt = provider === 'tavily'
        ? await this.searchTavily(trimmed, limit)
        : provider === 'exa'
          ? await this.searchExa(trimmed, limit)
          : await this.searchDuckDuckGo(trimmed, limit)

      if (attempt.success && attempt.data && attempt.data.length > 0) {
        return {
          success: true,
          data: attempt.data.slice(0, limit),
          durationMs: Date.now() - start,
        }
      }
      if (!attempt.success && attempt.error) {
        errors.push(`${provider}: ${attempt.error}`)
      }
    }

    if (errors.length > 0) {
      return {
        success: false,
        error: errors.join('; '),
        durationMs: Date.now() - start,
      }
    }
    return {
      success: true,
      data: [],
      durationMs: Date.now() - start,
    }
  }

  async searchTavily(query: string, limit = 10): Promise<CapabilityResult<SearchResult[]>> {
    const start = Date.now()
    const apiKey = this.resolveTavilyKey()
    if (!apiKey) {
      return {
        success: false,
        error: 'Tavily API key not configured (set TAVILY_API_KEY)',
        durationMs: Date.now() - start,
      }
    }

    const baseUrl = stripTrailingSlash(this.options.tavilyBaseUrl ?? DEFAULT_TAVILY_BASE_URL)
    const fetched = await safeFetchWithRedirects(
      this.fetchImpl,
      `${baseUrl}/search`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          api_key: apiKey,
          query,
          max_results: limit,
          search_depth: 'basic',
        }),
      },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )
    if (!fetched.ok) {
      return { success: false, error: fetched.error, durationMs: Date.now() - start }
    }
    if (!fetched.response.ok) {
      return {
        success: false,
        error: `Tavily API returned HTTP ${fetched.response.status}`,
        durationMs: Date.now() - start,
      }
    }

    const raw = await readBoundedResponseText(fetched.response, this.maxFetchBytes)
    try {
      const parsed = JSON.parse(raw.text) as {
        results?: Array<{ title?: string; url?: string; content?: string; score?: number }>
      }
      const results: SearchResult[] = (parsed.results ?? [])
        .filter(item => typeof item.url === 'string' && item.url.trim().length > 0)
        .map((item, idx) => ({
          title: (item.title ?? item.url ?? '').trim(),
          url: item.url!.trim(),
          snippet: (item.content ?? '').trim().slice(0, 1200),
          relevance: typeof item.score === 'number' ? Number(item.score.toFixed(2)) : Math.max(0.5, Number((0.92 - idx * 0.05).toFixed(2))),
        }))
      return {
        success: true,
        data: results.slice(0, limit),
        durationMs: Date.now() - start,
      }
    } catch {
      return { success: false, error: 'Tavily API returned invalid JSON', durationMs: Date.now() - start }
    }
  }

  private async searchExa(query: string, limit: number): Promise<CapabilityResult<SearchResult[]>> {
    const start = Date.now()
    const exa = new ExaCapability(this.eventBus, this.resolveExaKey(), {
      baseUrl: this.options.exaBaseUrl,
      fetchImpl: this.fetchImpl,
      timeoutMs: this.timeoutMs,
      allowLocal: this.allowLocal,
    })
    const res = await exa.webSearch(query, { numResults: limit })
    if (!res.success || !res.data) {
      return { success: false, error: res.error, durationMs: Date.now() - start }
    }
    return {
      success: true,
      data: res.data.map((item, idx) => ({
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        relevance: Math.max(0.5, Number((0.92 - idx * 0.05).toFixed(2))),
      })),
      durationMs: Date.now() - start,
    }
  }

  async searchDuckDuckGo(query: string, limit = 10): Promise<CapabilityResult<SearchResult[]>> {
    const start = Date.now()
    const htmlBase = stripTrailingSlash(this.options.duckDuckGoBaseUrl ?? DEFAULT_DDG_HTML_URL)
    const htmlUrl = `${htmlBase}/html/?q=${encodeURIComponent(query)}`
    const errors: string[] = []

    const htmlFetch = await safeFetchWithRedirects(
      this.fetchImpl,
      htmlUrl,
      {
        method: 'GET',
        headers: {
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'user-agent': 'scale-engine/search-router',
        },
      },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )

    if (htmlFetch.ok && htmlFetch.response.ok) {
      const body = await readBoundedResponseText(htmlFetch.response, this.maxFetchBytes)
      const parsedHtml = parseDuckDuckGoHtml(body.text, limit)
      if (parsedHtml.length > 0) {
        return { success: true, data: parsedHtml, durationMs: Date.now() - start }
      }
    } else if (!htmlFetch.ok) {
      errors.push(`ddg-html: ${htmlFetch.error}`)
    } else {
      errors.push(`ddg-html: HTTP ${htmlFetch.response.status}`)
    }

    // Fallback to DuckDuckGo Instant Answer JSON API
    const instantBase = stripTrailingSlash(this.options.duckDuckGoInstantUrl ?? DEFAULT_DDG_INSTANT_URL)
    const instantUrl = `${instantBase}/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`
    const instantFetch = await safeFetchWithRedirects(
      this.fetchImpl,
      instantUrl,
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'scale-engine/search-router',
        },
      },
      { allowLocal: this.allowLocal, timeoutMs: this.timeoutMs },
    )

    if (!instantFetch.ok) {
      errors.push(`ddg-instant: ${instantFetch.error}`)
      return { success: false, error: errors.join('; '), durationMs: Date.now() - start }
    }
    if (!instantFetch.response.ok) {
      errors.push(`ddg-instant: HTTP ${instantFetch.response.status}`)
      return { success: false, error: errors.join('; '), durationMs: Date.now() - start }
    }

    const instantBody = await readBoundedResponseText(instantFetch.response, this.maxFetchBytes)
    const instantResults = parseDuckDuckGoInstantJson(instantBody.text, limit)
    return {
      success: true,
      data: instantResults,
      durationMs: Date.now() - start,
    }
  }

  async fetch(
    url: string,
    options?: { allowLocal?: boolean; maxBytes?: number },
  ): Promise<CapabilityResult<{ content: string }>> {
    const start = Date.now()
    const allowLocal = options?.allowLocal ?? this.allowLocal
    const maxBytes = options?.maxBytes ?? this.maxFetchBytes

    const fetched = await safeFetchWithRedirects(
      this.fetchImpl,
      url,
      {
        method: 'GET',
        headers: {
          accept: 'text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5',
          'user-agent': 'scale-engine/search-router',
        },
      },
      { allowLocal, timeoutMs: this.timeoutMs },
    )

    if (!fetched.ok) {
      return { success: false, error: fetched.error, durationMs: Date.now() - start }
    }
    if (!fetched.response.ok) {
      return {
        success: false,
        error: `HTTP ${fetched.response.status} while fetching ${fetched.finalUrl}`,
        durationMs: Date.now() - start,
      }
    }

    const contentType = (fetched.response.headers.get('content-type') ?? '').toLowerCase()
    const { text } = await readBoundedResponseText(fetched.response, maxBytes)
    const content = contentType.includes('text/html') || /<!doctype\s+html|<html[\s>]|<body[\s>]|<script[\s>]/i.test(text)
      ? htmlToText(text)
      : text.trim()

    return {
      success: true,
      data: { content },
      durationMs: Date.now() - start,
    }
  }
}

function unwrapDuckDuckGoUrl(rawHref: string): string {
  const decoded = decodeHtmlEntities(rawHref).trim()
  if (!decoded) return ''
  try {
    const normalized = decoded.startsWith('//') ? `https:${decoded}` : decoded.startsWith('/') ? `https://duckduckgo.com${decoded}` : decoded
    const parsed = new URL(normalized)
    const uddg = parsed.searchParams.get('uddg')
    if (uddg) return uddg
    return normalized
  } catch {
    return decoded
  }
}

function parseDuckDuckGoHtml(html: string, limit: number): SearchResult[] {
  const results: SearchResult[] = []
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  const snippetPattern = /<(?:a|div|span)\b[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi

  const links: Array<{ url: string; title: string; index: number }> = []
  let anchorMatch: RegExpExecArray | null
  while ((anchorMatch = anchorPattern.exec(html)) !== null) {
    const attrs = anchorMatch[1]
    if (!/\bclass=["'][^"']*result__a[^"']*["']/i.test(attrs)) continue
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i)
    if (!hrefMatch) continue
    const url = unwrapDuckDuckGoUrl(hrefMatch[1])
    const title = htmlToText(anchorMatch[2])
    if (url && title) {
      links.push({ url, title, index: anchorMatch.index })
    }
  }

  const snippets: Array<{ text: string; index: number }> = []
  let snippetMatch: RegExpExecArray | null
  while ((snippetMatch = snippetPattern.exec(html)) !== null) {
    snippets.push({ text: htmlToText(snippetMatch[1]), index: snippetMatch.index })
  }

  for (let i = 0; i < links.length && results.length < limit; i += 1) {
    const current = links[i]
    const nextLinkIndex = i + 1 < links.length ? links[i + 1].index : Number.POSITIVE_INFINITY
    const matchedSnippet = snippets.find(s => s.index > current.index && s.index < nextLinkIndex)
    results.push({
      title: current.title,
      url: current.url,
      snippet: matchedSnippet?.text ?? '',
      relevance: Math.max(0.45, Number((0.88 - i * 0.05).toFixed(2))),
    })
  }

  return results
}

function parseDuckDuckGoInstantJson(rawJson: string, limit: number): SearchResult[] {
  try {
    const parsed = JSON.parse(rawJson) as {
      Heading?: string
      AbstractText?: string
      AbstractURL?: string
      RelatedTopics?: Array<{
        Text?: string
        FirstURL?: string
        Topics?: Array<{ Text?: string; FirstURL?: string }>
      }>
    }
    const results: SearchResult[] = []

    if (parsed.AbstractText && parsed.AbstractURL) {
      results.push({
        title: parsed.Heading || parsed.AbstractURL,
        url: parsed.AbstractURL,
        snippet: parsed.AbstractText,
        relevance: 0.9,
      })
    }

    const topics = parsed.RelatedTopics ?? []
    for (const topic of topics) {
      if (results.length >= limit) break
      if (topic.FirstURL && topic.Text) {
        results.push({
          title: topic.Text.split(' - ')[0]?.trim() || topic.FirstURL,
          url: topic.FirstURL,
          snippet: topic.Text,
          relevance: Math.max(0.5, Number((0.85 - results.length * 0.05).toFixed(2))),
        })
      } else if (Array.isArray(topic.Topics)) {
        for (const nested of topic.Topics) {
          if (results.length >= limit) break
          if (nested.FirstURL && nested.Text) {
            results.push({
              title: nested.Text.split(' - ')[0]?.trim() || nested.FirstURL,
              url: nested.FirstURL,
              snippet: nested.Text,
              relevance: Math.max(0.5, Number((0.85 - results.length * 0.05).toFixed(2))),
            })
          }
        }
      }
    }

    return results.slice(0, limit)
  } catch {
    return []
  }
}

export class UnifiedSearchRouter {
  private context7: Context7SearchCapability
  private exa: ExaCapability
  private webSearch: WebSearchCapability
  private cacheDir: string
  private cacheTtlMs: number
  private enableDiskCache: boolean
  private defaultLimit: number
  private now: () => number
  private hasTavilyKey: boolean

  constructor(options: UnifiedSearchRouterOptions = {}) {
    const projectDir = resolve(options.projectDir ?? process.cwd())
    const scaleRoot = options.scaleDir
      ? (isAbsolute(options.scaleDir) ? options.scaleDir : resolve(projectDir, options.scaleDir))
      : resolve(projectDir, '.scale')
    this.cacheDir = join(scaleRoot, 'cache', 'search')
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
    this.enableDiskCache = options.enableDiskCache ?? true
    this.defaultLimit = options.defaultLimit ?? 8
    this.now = options.now ?? (() => Date.now())

    const exaKey = options.exaApiKey ?? process.env.EXA_API_KEY
    const tavilyKey = options.tavilyApiKey ?? process.env.TAVILY_API_KEY
    this.hasTavilyKey = Boolean(tavilyKey?.trim())

    this.context7 = options.context7 ?? new Context7SearchCapability({
      baseUrl: options.context7BaseUrl,
      apiKey: options.context7ApiKey,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
      allowLocal: options.allowLocal,
    })

    this.exa = options.exa ?? new ExaCapability(options.eventBus, exaKey, {
      baseUrl: options.exaBaseUrl,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
      allowLocal: options.allowLocal,
    })

    this.webSearch = options.webSearch ?? new WebSearchCapability(
      options.eventBus,
      { enabled: true, defaultLimit: this.defaultLimit },
      {
        tavilyApiKey: tavilyKey,
        exaApiKey: exaKey,
        tavilyBaseUrl: options.tavilyBaseUrl,
        exaBaseUrl: options.exaBaseUrl,
        duckDuckGoBaseUrl: options.duckDuckGoBaseUrl,
        duckDuckGoInstantUrl: options.duckDuckGoInstantUrl,
        fetchImpl: options.fetchImpl,
        timeoutMs: options.timeoutMs,
        allowLocal: options.allowLocal,
      },
    )
  }

  getCacheDir(): string {
    return this.cacheDir
  }

  classifyIntent(query: string): SearchIntent {
    return classifySearchIntent(query)
  }

  resolveRoute(intent: SearchIntent): SearchSourceProvider[] {
    if (intent === 'library-docs') {
      const route: SearchSourceProvider[] = ['context7']
      if (this.hasTavilyKey) route.push('tavily')
      if (this.exa.isAvailable()) route.push('exa')
      route.push('duckduckgo')
      return route
    }
    if (intent === 'code-research') {
      const route: SearchSourceProvider[] = []
      if (this.exa.isAvailable()) route.push('exa')
      if (this.hasTavilyKey) route.push('tavily')
      route.push('duckduckgo')
      return route
    }
    const route: SearchSourceProvider[] = ['duckduckgo']
    if (this.hasTavilyKey) route.push('tavily')
    if (this.exa.isAvailable()) route.push('exa')
    return route
  }

  async search(query: string, options: UnifiedSearchQueryOptions = {}): Promise<UnifiedSearchResult> {
    const start = this.now()
    const trimmed = query.trim()
    const limit = Math.max(1, options.limit ?? this.defaultLimit)
    const intent = options.intent ?? this.classifyIntent(trimmed)
    const route = options.providers && options.providers.length > 0
      ? options.providers
      : this.resolveRoute(intent)
    const cacheKey = this.computeCacheKey(trimmed, intent, limit, route)

    if (!trimmed) {
      return {
        query: trimmed,
        intent,
        providersTried: [],
        cached: false,
        cacheKey,
        results: [],
        citations: [],
        warnings: ['Search query must not be empty'],
        durationMs: Math.max(0, this.now() - start),
      }
    }

    if (this.enableDiskCache && !options.bypassCache) {
      const cached = this.readCacheEntry(cacheKey)
      if (cached) {
        return {
          query: trimmed,
          intent: cached.intent,
          providersTried: cached.providersTried,
          providerUsed: cached.providerUsed,
          cached: true,
          cacheKey,
          results: cached.results,
          citations: cached.citations,
          warnings: [],
          durationMs: Math.max(0, this.now() - start),
        }
      }
    }

    const providersTried: SearchSourceProvider[] = []
    const warnings: string[] = []
    const collected: Array<{ provider: SearchSourceProvider; item: SearchResult }> = []
    let providerUsed: SearchSourceProvider | undefined

    for (const provider of route) {
      providersTried.push(provider)
      const res = await this.executeProvider(provider, trimmed, limit, options)
      if (res.success && res.data && res.data.length > 0) {
        if (!providerUsed) providerUsed = provider
        for (const item of res.data) {
          collected.push({ provider, item })
        }
        // Stop once primary routed provider supplies results unless caller requested explicit multi-provider fan-out
        if (!options.providers || options.providers.length <= 1) break
      } else if (!res.success && res.error) {
        warnings.push(`${provider}: ${res.error}`)
      }
    }

    const retrievedAt = new Date(this.now()).toISOString()
    const { results, citations } = dedupeAndCite(collected, limit, retrievedAt)

    if (this.enableDiskCache && results.length > 0) {
      this.writeCacheEntry({
        version: 1,
        cacheKey,
        query: trimmed,
        intent,
        cachedAt: this.now(),
        expiresAt: this.now() + this.cacheTtlMs,
        providersTried,
        providerUsed,
        results,
        citations,
      })
    }

    return {
      query: trimmed,
      intent,
      providersTried,
      providerUsed,
      cached: false,
      cacheKey,
      results,
      citations,
      warnings,
      durationMs: Math.max(0, this.now() - start),
    }
  }

  async fetch(url: string, options?: { allowLocal?: boolean; maxBytes?: number }): Promise<CapabilityResult<{ content: string }>> {
    return this.webSearch.fetch(url, options)
  }

  clearCache(): number {
    if (!existsSync(this.cacheDir)) return 0
    let removed = 0
    for (const entry of readdirSync(this.cacheDir)) {
      if (!entry.endsWith('.json')) continue
      try {
        rmSync(join(this.cacheDir, entry), { force: true })
        removed += 1
      } catch {
        // ignore individual file cleanup errors
      }
    }
    return removed
  }

  private async executeProvider(
    provider: SearchSourceProvider,
    query: string,
    limit: number,
    options: UnifiedSearchQueryOptions,
  ): Promise<CapabilityResult<SearchResult[]>> {
    if (provider === 'context7') {
      return this.context7.search(query, {
        limit,
        library: options.library,
        topic: options.topic,
      })
    }
    if (provider === 'exa') {
      const exaRes = await this.exa.webSearch(query, { numResults: limit })
      if (!exaRes.success || !exaRes.data) {
        return { success: false, error: exaRes.error, durationMs: exaRes.durationMs }
      }
      return {
        success: true,
        data: exaRes.data.map((item, idx) => ({
          title: item.title,
          url: item.url,
          snippet: item.snippet,
          relevance: Math.max(0.5, Number((0.94 - idx * 0.05).toFixed(2))),
        })),
        durationMs: exaRes.durationMs,
      }
    }
    if (provider === 'tavily') {
      return this.webSearch.searchTavily(query, limit)
    }
    return this.webSearch.searchDuckDuckGo(query, limit)
  }

  private computeCacheKey(
    query: string,
    intent: SearchIntent,
    limit: number,
    route: SearchSourceProvider[],
  ): string {
    return createHash('sha256')
      .update(JSON.stringify({ query: query.toLowerCase(), intent, limit, route }))
      .digest('hex')
      .slice(0, 32)
  }

  private readCacheEntry(cacheKey: string): SearchCacheEntry | null {
    const filePath = join(this.cacheDir, `${cacheKey}.json`)
    if (!existsSync(filePath)) return null
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<SearchCacheEntry>
      if (parsed.version !== 1 || typeof parsed.expiresAt !== 'number' || !Array.isArray(parsed.results)) {
        return null
      }
      if (this.now() >= parsed.expiresAt) {
        return null
      }
      return parsed as SearchCacheEntry
    } catch {
      return null
    }
  }

  private writeCacheEntry(entry: SearchCacheEntry): void {
    try {
      mkdirSync(this.cacheDir, { recursive: true })
      const filePath = join(this.cacheDir, `${entry.cacheKey}.json`)
      writeFileSync(filePath, JSON.stringify(entry, null, 2), 'utf-8')
    } catch {
      // Cache persistence is best-effort and must never fail search results
    }
  }
}

function dedupeAndCite(
  entries: Array<{ provider: SearchSourceProvider; item: SearchResult }>,
  limit: number,
  retrievedAt: string,
): { results: RoutedSearchResult[]; citations: SearchCitation[] } {
  const byCanonical = new Map<string, { provider: SearchSourceProvider; item: SearchResult }>()
  const order: string[] = []

  for (const entry of entries) {
    const rawUrl = entry.item.url?.trim()
    if (!rawUrl) continue
    const canonical = normalizeUrlForDedupe(rawUrl)
    const existing = byCanonical.get(canonical)
    if (!existing) {
      byCanonical.set(canonical, entry)
      order.push(canonical)
    } else if ((entry.item.relevance ?? 0) > (existing.item.relevance ?? 0)) {
      byCanonical.set(canonical, entry)
    }
  }

  const results: RoutedSearchResult[] = []
  const citations: SearchCitation[] = []

  for (const canonical of order) {
    if (results.length >= limit) break
    const chosen = byCanonical.get(canonical)!
    const citationIndex = results.length + 1
    let domain = ''
    try {
      domain = new URL(chosen.item.url).hostname.toLowerCase()
    } catch {
      domain = ''
    }

    const citation: SearchCitation = {
      id: `[${citationIndex}]`,
      title: chosen.item.title,
      url: chosen.item.url,
      provider: chosen.provider,
      retrievedAt,
      domain,
    }
    citations.push(citation)
    results.push({
      ...chosen.item,
      provider: chosen.provider,
      citation,
    })
  }

  return { results, citations }
}
