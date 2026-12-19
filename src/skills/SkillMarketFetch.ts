// SCALE Engine — Safe Cloud Market Fetch Helpers
// Enforces HTTPS-only remote access, SSRF host blocking, AbortController timeouts,
// and mirror/CDN fallbacks for GitHub and skills.sh registries.

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface MarketUrlValidationOptions {
  allowLocal?: boolean
}

export interface MarketFetchOptions extends MarketUrlValidationOptions {
  timeoutMs?: number
  fetchImpl?: FetchLike
  headers?: Record<string, string>
}

const PRIVATE_IP_RE = /^(?:127\.|10\.|169\.254\.|192\.168\.|0\.|172\.(?:1[6-9]|2\d|3[01])\.)/

export function validateMarketUrl(rawUrl: string, options: MarketUrlValidationOptions = {}): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('Market URL cannot be empty.')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid market URL: ${rawUrl}`)
  }

  const protocol = parsed.protocol.toLowerCase()
  if (options.allowLocal) {
    if (protocol !== 'https:' && protocol !== 'http:') {
      throw new Error(`Unsupported market URL protocol: ${protocol}`)
    }
    return parsed
  }

  if (protocol !== 'https:') {
    throw new Error(`Market URL must use HTTPS (got ${protocol}): ${rawUrl}`)
  }

  const host = parsed.hostname.toLowerCase()
  if (
    host === 'localhost'
    || host === '[::1]'
    || host === '::1'
    || host.endsWith('.local')
    || PRIVATE_IP_RE.test(host)
  ) {
    throw new Error(`Blocked private/loopback market host: ${host}`)
  }

  return parsed
}

export async function fetchWithTimeout(
  rawUrl: string,
  options: MarketFetchOptions = {},
): Promise<Response> {
  const validated = validateMarketUrl(rawUrl, options)
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 8000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(validated.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'scale-engine-skill-market/1.0',
        ...options.headers,
      },
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

function githubRawToJsDelivr(rawUrl: string): string | null {
  const match = rawUrl.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i)
  if (!match) return null
  const [, owner, repo, ref, filePath] = match
  return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${filePath}`
}

export async function fetchGitHubWithMirrors(
  rawUrl: string,
  options: MarketFetchOptions = {},
): Promise<Response> {
  const candidates = [rawUrl]
  const jsdelivr = githubRawToJsDelivr(rawUrl)
  if (jsdelivr) candidates.push(jsdelivr)

  let lastError: unknown
  let lastResp: Response | undefined
  for (const candidate of candidates) {
    try {
      const resp = await fetchWithTimeout(candidate, options)
      if (resp.ok) return resp
      lastResp = resp
    } catch (err) {
      lastError = err
    }
  }
  if (lastResp) return lastResp
  throw lastError instanceof Error ? lastError : new Error(`All GitHub mirrors failed for ${rawUrl}`)
}

export async function fetchSkillsShWithFallback(options: MarketFetchOptions = {}): Promise<Response> {
  const endpoints = [
    'https://skills.sh/api/index',
    'https://cdn.jsdelivr.net/gh/skills-sh/registry@main/index.json',
  ]

  let lastError: unknown
  let lastResp: Response | undefined
  for (const endpoint of endpoints) {
    try {
      const resp = await fetchWithTimeout(endpoint, options)
      if (resp.ok) return resp
      lastResp = resp
    } catch (err) {
      lastError = err
    }
  }
  if (lastResp) return lastResp
  throw lastError instanceof Error ? lastError : new Error('All skills.sh endpoints failed')
}
