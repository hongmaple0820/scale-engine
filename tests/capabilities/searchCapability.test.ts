import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  classifySearchIntent,
  Context7SearchCapability,
  ExaCapability,
  htmlToText,
  normalizeUrlForDedupe,
  UnifiedSearchRouter,
  validateSearchUrl,
  WebSearchCapability,
  type FetchLike,
} from '../../src/capabilities/SearchCapability.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    safeRmSync(dir)
  }
})

function makeScaleDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-search-cache-'))
  tempDirs.push(dir)
  return dir
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function textResponse(body: string, contentType = 'text/plain; charset=utf-8', status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType, ...headers },
  })
}

describe('SSRF & HTTPS URL safety guard + HTML-to-text extractor', () => {
  it('blocks file://, non-HTTPS, loopback, private IPv4/IPv6, cloud metadata, and embedded credentials by default', () => {
    const blockedUrls = [
      'file:///etc/passwd',
      'file://C:/Windows/win.ini',
      'http://public.example.dev/docs',
      'javascript:alert(1)',
      'https://localhost/secret',
      'https://sub.localhost/secret',
      'https://127.0.0.1/api',
      'https://10.0.0.1/internal',
      'https://172.16.4.2/internal',
      'https://192.168.1.50/admin',
      'https://169.254.169.254/latest/meta-data/',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://[::1]/local',
      'https://[fc00::1]/ula',
      'https://[fe80::1]/link-local',
      'https://[::ffff:127.0.0.1]/mapped',
      'https://user:pass@public.example.dev/',
    ]

    for (const url of blockedUrls) {
      const result = validateSearchUrl(url)
      expect(result.safe, `Expected ${url} to be blocked`).toBe(false)
    }

    expect(validateSearchUrl('https://docs.vitest.dev/guide/').safe).toBe(true)
    expect(validateSearchUrl('http://127.0.0.1:8787/docs', { allowLocal: true }).safe).toBe(true)
    expect(validateSearchUrl('file:///etc/passwd', { allowLocal: true }).safe).toBe(false)
  })

  it('rejects unsafe URLs and SSRF redirects in WebSearchCapability.fetch without leaking to private targets', async () => {
    const calls: string[] = []
    const mockFetch: FetchLike = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url === 'https://public.site.dev/redirect') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/internal-admin' },
        })
      }
      return textResponse('ok')
    }

    const web = new WebSearchCapability(undefined, { enabled: true, defaultLimit: 5 }, { fetchImpl: mockFetch })

    const fileRes = await web.fetch('file:///etc/passwd')
    expect(fileRes.success).toBe(false)
    expect(fileRes.error).toContain('file://')

    const localRes = await web.fetch('https://127.0.0.1/secret')
    expect(localRes.success).toBe(false)
    expect(localRes.error).toContain('Blocked unsafe URL')

    const privateRes = await web.fetch('https://192.168.0.10/router')
    expect(privateRes.success).toBe(false)
    expect(calls).toHaveLength(0)

    // SSRF redirect guard: first hop hits public URL, redirect to loopback is blocked
    const redirectRes = await web.fetch('https://public.site.dev/redirect')
    expect(redirectRes.success).toBe(false)
    expect(redirectRes.error).toContain('Blocked unsafe URL')
    expect(calls).toEqual(['https://public.site.dev/redirect'])
  })

  it('strips script/style/comment tags, decodes entities, and enforces byte caps in fetch()', async () => {
    const sampleHtml = [
      '<!doctype html>',
      '<html><head>',
      '<style>body { color: red; }</style>',
      '<script>console.log("evil payload")</script>',
      '</head><body>',
      '<!-- secret comment -->',
      '<h1>SCALE &amp; AST RepoMap</h1>',
      '<p>Zero-CLI &lt;graph&gt; retrieval.</p>',
      '</body></html>',
    ].join('\n')

    expect(htmlToText(sampleHtml)).toBe('SCALE & AST RepoMap\nZero-CLI <graph> retrieval.')

    const largeText = 'A'.repeat(2000)
    const mockFetch: FetchLike = async (input) => {
      if (String(input).includes('/html')) {
        return textResponse(sampleHtml, 'text/html; charset=utf-8')
      }
      return textResponse(largeText, 'text/plain; charset=utf-8')
    }

    const web = new WebSearchCapability(
      undefined,
      { enabled: true, defaultLimit: 5 },
      { fetchImpl: mockFetch, maxFetchBytes: 128 },
    )

    const htmlRes = await web.fetch('https://docs.scale.dev/html', { maxBytes: 4096 })
    expect(htmlRes.success).toBe(true)
    expect(htmlRes.data?.content).toBe('SCALE & AST RepoMap\nZero-CLI <graph> retrieval.')
    expect(htmlRes.data?.content).not.toContain('evil payload')
    expect(htmlRes.data?.content).not.toContain('color: red')

    const cappedRes = await web.fetch('https://docs.scale.dev/large')
    expect(cappedRes.success).toBe(true)
    expect(cappedRes.data?.content.length).toBe(128)
  })
})

describe('Context7SearchCapability, ExaCapability, and WebSearchCapability providers', () => {
  it('resolves library ID and fetches docs from Context7, handling unreachable errors gracefully', async () => {
    const requestedUrls: string[] = []
    const mockFetch: FetchLike = async (input) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/search?query=')) {
        return jsonResponse({
          results: [
            { id: '/vitest-dev/vitest', title: 'Vitest', description: 'Vite-native unit testing framework' },
          ],
        })
      }
      if (url.includes('/vitest-dev/vitest?type=txt')) {
        return textResponse('# Mocking Fetch\nUse vi.fn() or injectable fetchImpl for deterministic tests.\n\n# Timers\nUse vi.useFakeTimers().')
      }
      return textResponse('not found', 'text/plain', 404)
    }

    const c7 = new Context7SearchCapability({
      baseUrl: 'https://context7.test/api/v1',
      fetchImpl: mockFetch,
    })

    const res = await c7.search('vitest mock fetch docs', { limit: 3 })
    expect(res.success).toBe(true)
    expect(res.data).toHaveLength(2)
    expect(res.data![0].title).toContain('Vitest: Mocking Fetch')
    expect(res.data![0].url).toBe('https://context7.com/vitest-dev/vitest')
    expect(requestedUrls[0]).toContain('https://context7.test/api/v1/search?query=vitest')
    expect(requestedUrls[1]).toContain('https://context7.test/api/v1/vitest-dev/vitest?type=txt')

    // Unreachable network error returns structured failure without throwing
    const offlineC7 = new Context7SearchCapability({
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    const errRes = await offlineC7.search('vitest docs')
    expect(errRes.success).toBe(false)
    expect(errRes.error).toContain('Context7 unreachable')
  })

  it('posts real JSON payload with x-api-key to Exa and returns structured error when key is missing', async () => {
    const missingKeyExa = new ExaCapability(undefined, undefined, {
      fetchImpl: vi.fn<FetchLike>(),
    })
    expect(missingKeyExa.isAvailable()).toBe(false)
    const missingRes = await missingKeyExa.webSearch('pagerank ast repomap')
    expect(missingRes.success).toBe(false)
    expect(missingRes.error).toContain('Exa API key not configured')

    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const mockFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input)
      capturedInit = init
      return jsonResponse({
        results: [
          {
            title: 'Aider RepoMap Architecture',
            url: 'https://github.com/Aider-AI/aider/blob/main/aider/repomap.py',
            highlights: ['Uses tree-sitter AST tags and personalized PageRank over dependency graphs.'],
            author: 'Paul Gauthier',
            publishedDate: '2025-02-01',
          },
        ],
      })
    }

    const exa = new ExaCapability(undefined, 'exa_live_secret_123', { fetchImpl: mockFetch })
    expect(exa.isAvailable()).toBe(true)
    const searchRes = await exa.webSearch('aider repomap pagerank', { numResults: 3 })
    expect(searchRes.success).toBe(true)
    expect(capturedUrl).toBe('https://api.exa.ai/search')
    expect(capturedInit?.method).toBe('POST')
    expect((capturedInit?.headers as Record<string, string>)['x-api-key']).toBe('exa_live_secret_123')
    expect(JSON.parse(String(capturedInit?.body))).toMatchObject({
      query: 'aider repomap pagerank',
      numResults: 3,
    })
    expect(searchRes.data).toEqual([
      {
        title: 'Aider RepoMap Architecture',
        url: 'https://github.com/Aider-AI/aider/blob/main/aider/repomap.py',
        snippet: 'Uses tree-sitter AST tags and personalized PageRank over dependency graphs.',
        author: 'Paul Gauthier',
        publishedDate: '2025-02-01',
      },
    ])

    const ctxRes = await exa.getCodeContext('aider repomap', { tokensNum: 500 })
    expect(ctxRes.success).toBe(true)
    expect(ctxRes.data).toContain('[1] Aider RepoMap Architecture')
  })

  it('supports Tavily API and zero-key DuckDuckGo HTML + Instant fallback in WebSearchCapability', async () => {
    const tavilyFetch: FetchLike = async (input, init) => {
      expect(String(input)).toBe('https://api.tavily.com/search')
      expect(init?.method).toBe('POST')
      return jsonResponse({
        results: [
          {
            title: 'Tavily Real Result',
            url: 'https://docs.tavily.com/guides/search',
            content: 'High precision search API for LLM agents.',
            score: 0.96,
          },
        ],
      })
    }

    const tavilyWeb = new WebSearchCapability(
      undefined,
      { enabled: true, defaultLimit: 5 },
      { tavilyApiKey: 'tvly-test-key', fetchImpl: tavilyFetch },
    )
    const tavilyRes = await tavilyWeb.search('agent search benchmark')
    expect(tavilyRes.success).toBe(true)
    expect(tavilyRes.data![0]).toMatchObject({
      title: 'Tavily Real Result',
      url: 'https://docs.tavily.com/guides/search',
      relevance: 0.96,
    })

    // Zero-key DuckDuckGo HTML scraping with redirect unwrap
    const ddgHtml = `
      <div class="result">
        <a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fvitest.dev%2Fguide%2F" class="result__a">Vitest Guide</a>
        <a class="result__snippet">Next generation testing framework powered by Vite.</a>
      </div>
    `
    const ddgHtmlWeb = new WebSearchCapability(
      undefined,
      { enabled: true, defaultLimit: 5 },
      {
        tavilyApiKey: '',
        exaApiKey: '',
        fetchImpl: async () => textResponse(ddgHtml, 'text/html'),
      },
    )
    const ddgRes = await ddgHtmlWeb.search('vitest guide', { provider: 'duckduckgo' })
    expect(ddgRes.success).toBe(true)
    expect(ddgRes.data).toEqual([
      {
        title: 'Vitest Guide',
        url: 'https://vitest.dev/guide/',
        snippet: 'Next generation testing framework powered by Vite.',
        relevance: 0.88,
      },
    ])

    // DuckDuckGo Instant Answer JSON fallback when HTML page has no results
    const ddgInstantWeb = new WebSearchCapability(
      undefined,
      { enabled: true, defaultLimit: 5 },
      {
        tavilyApiKey: '',
        exaApiKey: '',
        fetchImpl: async (input) => {
          const url = String(input)
          if (url.includes('html.duckduckgo.com')) {
            return textResponse('<html><body>No links</body></html>', 'text/html')
          }
          return jsonResponse({
            Heading: 'PageRank',
            AbstractText: 'PageRank is an algorithm used to rank nodes in a directed graph.',
            AbstractURL: 'https://en.wikipedia.org/wiki/PageRank',
          })
        },
      },
    )
    const instantRes = await ddgInstantWeb.search('PageRank', { provider: 'duckduckgo' })
    expect(instantRes.success).toBe(true)
    expect(instantRes.data![0]).toMatchObject({
      title: 'PageRank',
      url: 'https://en.wikipedia.org/wiki/PageRank',
    })
  })
})

describe('UnifiedSearchRouter — intent routing, URL dedupe, citations, and 30m disk TTL cache', () => {
  it('classifies search intents accurately and routes each intent to the expected primary provider', async () => {
    expect(classifySearchIntent('hono middleware documentation')).toBe('library-docs')
    expect(classifySearchIntent('@modelcontextprotocol/sdk stdio transport')).toBe('library-docs')
    expect(classifySearchIntent('github pagerank ast repomap benchmark paper')).toBe('code-research')
    expect(classifySearchIntent('best coffee shops in tokyo')).toBe('general-web')

    const hitUrls: string[] = []
    const mockFetch: FetchLike = async (input) => {
      const url = String(input)
      hitUrls.push(url)
      if (url.includes('context7.com/api/v1/search')) {
        return jsonResponse({ results: [{ id: '/honojs/hono', title: 'Hono' }] })
      }
      if (url.includes('context7.com/api/v1/honojs/hono')) {
        return textResponse('# Middleware\nUse app.use() to register Hono middleware.')
      }
      if (url.includes('api.exa.ai/search')) {
        return jsonResponse({
          results: [
            { title: 'PageRank RepoMap Paper', url: 'https://arxiv.org/abs/2601.00001', text: 'Graph retrieval benchmark.' },
          ],
        })
      }
      if (url.includes('html.duckduckgo.com')) {
        return textResponse(
          '<a class="result__a" href="https://tokyo.travel/coffee">Tokyo Coffee Guide</a><div class="result__snippet">Specialty roasters in Shibuya.</div>',
          'text/html',
        )
      }
      return textResponse('', 'text/plain', 404)
    }

    const scaleDir = makeScaleDir()
    const router = new UnifiedSearchRouter({
      scaleDir,
      exaApiKey: 'exa-key',
      tavilyApiKey: 'tavily-key',
      fetchImpl: mockFetch,
    })

    const docsResult = await router.search('hono middleware documentation')
    expect(docsResult.intent).toBe('library-docs')
    expect(docsResult.providerUsed).toBe('context7')
    expect(docsResult.citations[0]).toMatchObject({
      id: '[1]',
      provider: 'context7',
      domain: 'context7.com',
    })

    const researchResult = await router.search('github pagerank ast repomap benchmark paper')
    expect(researchResult.intent).toBe('code-research')
    expect(researchResult.providerUsed).toBe('exa')
    expect(researchResult.citations[0]).toMatchObject({
      id: '[1]',
      provider: 'exa',
      domain: 'arxiv.org',
    })

    const webResult = await router.search('best coffee shops in tokyo')
    expect(webResult.intent).toBe('general-web')
    expect(webResult.providerUsed).toBe('duckduckgo')
    expect(webResult.citations[0]).toMatchObject({
      id: '[1]',
      provider: 'duckduckgo',
      domain: 'tokyo.travel',
    })
  })

  it('deduplicates canonical URLs (tracking params, trailing slashes, fragments) across providers and attaches citations', async () => {
    expect(normalizeUrlForDedupe('https://Docs.Vitest.Dev/guide/?utm_source=x&a=1#top')).toBe(
      'https://docs.vitest.dev/guide?a=1',
    )

    const mockFetch: FetchLike = async (input) => {
      const url = String(input)
      if (url.includes('api.exa.ai/search')) {
        return jsonResponse({
          results: [
            { title: 'Exa Copy', url: 'https://docs.vitest.dev/guide/?utm_source=exa#intro', text: 'Exa snippet' },
            { title: 'Unique Exa', url: 'https://github.com/vitest-dev/vitest', text: 'Repo snippet' },
          ],
        })
      }
      if (url.includes('api.tavily.com/search')) {
        return jsonResponse({
          results: [
            { title: 'Tavily Higher Relevance Copy', url: 'https://docs.vitest.dev/guide/', content: 'Tavily snippet', score: 0.99 },
          ],
        })
      }
      return jsonResponse({ results: [] })
    }

    const scaleDir = makeScaleDir()
    const router = new UnifiedSearchRouter({
      scaleDir,
      exaApiKey: 'exa-key',
      tavilyApiKey: 'tavily-key',
      fetchImpl: mockFetch,
    })

    const res = await router.search('vitest architecture comparison', {
      providers: ['exa', 'tavily'],
      limit: 5,
    })

    expect(res.providersTried).toEqual(['exa', 'tavily'])
    expect(res.results).toHaveLength(2)
    expect(res.results[0].title).toBe('Tavily Higher Relevance Copy')
    expect(res.results[0].provider).toBe('tavily')
    expect(res.results[0].citation.id).toBe('[1]')
    expect(res.results[1].url).toBe('https://github.com/vitest-dev/vitest')
    expect(res.results[1].citation.id).toBe('[2]')
    expect(res.citations).toHaveLength(2)
  })

  it('caches search results on disk under <scaleDir>/cache/search/ for 30 minutes and refreshes after TTL expiry', async () => {
    let currentTime = 1_700_000_000_000
    let fetchCount = 0

    const mockFetch: FetchLike = async () => {
      fetchCount += 1
      return jsonResponse({
        results: [
          {
            title: `Exa Run ${fetchCount}`,
            url: `https://github.com/scale-engine/run-${fetchCount}`,
            text: `Captured on run ${fetchCount}`,
          },
        ],
      })
    }

    const scaleDir = makeScaleDir()
    const router = new UnifiedSearchRouter({
      scaleDir,
      exaApiKey: 'exa-key',
      fetchImpl: mockFetch,
      now: () => currentTime,
    })

    // First call -> network miss -> persisted under <scaleDir>/cache/search/
    const first = await router.search('ast repomap algorithm github')
    expect(first.cached).toBe(false)
    expect(fetchCount).toBe(1)
    expect(first.results[0].title).toBe('Exa Run 1')

    const cacheDir = join(scaleDir, 'cache', 'search')
    expect(existsSync(cacheDir)).toBe(true)
    expect(readdirSync(cacheDir).filter(f => f.endsWith('.json'))).toHaveLength(1)

    // 29 minutes later -> still within 30m TTL -> cache hit, 0 extra network calls
    currentTime += 29 * 60 * 1000
    const second = await router.search('ast repomap algorithm github')
    expect(second.cached).toBe(true)
    expect(fetchCount).toBe(1)
    expect(second.results[0].title).toBe('Exa Run 1')

    // Advance past 30m TTL -> expired -> live refresh
    currentTime += 2 * 60 * 1000
    const third = await router.search('ast repomap algorithm github')
    expect(third.cached).toBe(false)
    expect(fetchCount).toBe(2)
    expect(third.results[0].title).toBe('Exa Run 2')

    const removed = router.clearCache()
    expect(removed).toBe(1)
    expect(readdirSync(cacheDir).filter(f => f.endsWith('.json'))).toHaveLength(0)
  })
})
