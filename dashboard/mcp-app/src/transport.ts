import type { AppActionResponse, StudioAppState } from './types'

export interface HostCapabilities {
  openLinks?: unknown
  serverTools?: unknown
}

export interface HostContext {
  theme?: 'light' | 'dark'
  styles?: { variables?: Record<string, string> }
}

/** 统一双端传输适配接口：内嵌走 SEP-1865 MCP JSON-RPC，浏览器走 HTTP+SSE。 */
export interface StudioTransport {
  connect(): Promise<void>
  callTool(name: string, args?: Record<string, unknown>): Promise<AppActionResponse>
  callAction(action: string, params?: Record<string, unknown>): Promise<AppActionResponse>
  refreshState(): Promise<AppActionResponse>
  openPageInBrowser(page: string): Promise<void>
  onPushPayload(listener: (payload: AppActionResponse) => void): () => void
  destroy(): void
}

type RpcHandler = (result: unknown, error?: { code?: number; message?: string }) => void

/**
 * SEP-1865 MCP App 宿主传输实现，通过 window.parent.postMessage 与 IDE 宿主双向通信。
 */
export class McpStudioTransport implements StudioTransport {
  private seq = 1
  private pending = new Map<string, RpcHandler>()
  private listeners = new Set<(payload: AppActionResponse) => void>()
  private hostCaps: HostCapabilities = {}
  private readonly boundHandler: (event: MessageEvent) => void

  constructor(private readonly version: string) {
    this.boundHandler = (event: MessageEvent) => this.handleMessage(event)
    window.addEventListener('message', this.boundHandler)
  }

  public isEmbedded(): boolean {
    return Boolean(window.parent && window.parent !== window)
  }

  public onPushPayload(listener: (payload: AppActionResponse) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emitPayload(payload: AppActionResponse): void {
    for (const listener of this.listeners) listener(payload)
  }

  private post(msg: Record<string, unknown>): void {
    if (this.isEmbedded()) {
      window.parent.postMessage(msg, '*')
    }
  }

  public applyHostContext(ctx: HostContext): void {
    if (!ctx || typeof ctx !== 'object') return
    if (ctx.theme === 'light' || ctx.theme === 'dark') {
      document.documentElement.setAttribute('data-theme', ctx.theme)
      document.documentElement.style.colorScheme = ctx.theme
    }
    const vars = ctx.styles?.variables
    if (!vars || typeof vars !== 'object') return
    for (const [key, val] of Object.entries(vars)) {
      if (typeof val === 'string') {
        document.documentElement.style.setProperty(key, val)
      }
    }
  }

  private handleMessage(event: MessageEvent): void {
    const msg = event?.data as Record<string, unknown> | undefined
    if (!msg || typeof msg !== 'object') return

    if (msg.method === 'ping' && msg.id !== undefined) {
      this.post({ jsonrpc: '2.0', id: msg.id, result: {} })
      return
    }
    if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
      this.applyHostContext(msg.params as HostContext)
      return
    }
    if (msg.method === 'ui/notifications/tool-result' && msg.params) {
      const payload = extractResultPayload(msg.params)
      if (payload) this.emitPayload(payload)
      return
    }
    if (typeof msg.id === 'string' && this.pending.has(msg.id)) {
      const cb = this.pending.get(msg.id)!
      this.pending.delete(msg.id)
      cb(msg.result, msg.error as { code?: number; message?: string } | undefined)
    }
  }

  private request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.isEmbedded()) {
      return Promise.reject(new Error('当前处于独立预览模式，请在 Antigravity 中操作或运行 scale open'))
    }
    return new Promise<T>((resolve, reject) => {
      const id = `scale-studio-${this.seq++}`
      this.pending.set(id, (result, error) => {
        if (error) reject(new Error(error.message || 'MCP Host RPC error'))
        else resolve(result as T)
      })
      this.post({ jsonrpc: '2.0', id, method, params })
    })
  }

  public async connect(): Promise<void> {
    if (!this.isEmbedded()) return
    const res = await this.request<{ hostCapabilities?: HostCapabilities; hostContext?: HostContext }>(
      'ui/initialize',
      {
        protocolVersion: '2026-01-26',
        appInfo: { name: 'SCALE Governance Studio', version: this.version },
        appCapabilities: {},
      },
    )
    if (res?.hostCapabilities) this.hostCaps = res.hostCapabilities
    if (res?.hostContext) this.applyHostContext(res.hostContext)
    this.post({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await this.callTool('scale_app_state', {})
  }

  public async callTool(name: string, args: Record<string, unknown> = {}): Promise<AppActionResponse> {
    const res = await this.request<unknown>('tools/call', { name, arguments: args })
    const payload = extractResultPayload(res) ?? {}
    if ((payload as { isError?: boolean }).isError && (payload as { error?: string }).error) {
      throw new Error(String((payload as { error?: string }).error))
    }
    this.emitPayload(payload)
    return payload
  }

  public async callAction(action: string, params: Record<string, unknown> = {}): Promise<AppActionResponse> {
    return this.callTool('scale_app_action', { action, ...params })
  }

  public async refreshState(): Promise<AppActionResponse> {
    await this.callTool('scale_stats', {})
    return this.callTool('scale_app_state', {})
  }

  public async openPageInBrowser(page: string): Promise<void> {
    if (this.hostCaps.openLinks && this.isEmbedded()) {
      const res = await this.callAction('open_browser', { page })
      if (typeof res.url === 'string' && /^https?:\/\//i.test(res.url)) {
        await this.request('ui/open-link', { url: res.url })
      }
      return
    }
    await this.callAction('open_browser', { page })
  }

  public destroy(): void {
    window.removeEventListener('message', this.boundHandler)
    this.listeners.clear()
    this.pending.clear()
  }
}

/** 浏览器直连 HTTP+SSE 传输预留实现，供 Phase 3 统一切换 browser 端使用。 */
export class HttpStudioTransport implements StudioTransport {
  private listeners = new Set<(payload: AppActionResponse) => void>()

  constructor(private readonly baseUrl = '') {}

  public async connect(): Promise<void> {
    await this.refreshState()
  }

  public async callTool(_name: string, _args: Record<string, unknown> = {}): Promise<AppActionResponse> {
    return this.refreshState()
  }

  public async callAction(action: string, params: Record<string, unknown> = {}): Promise<AppActionResponse> {
    const res = await fetch(`${this.baseUrl}/api/app/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...params }),
    })
    const payload = (await res.json()) as AppActionResponse
    if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`)
    for (const listener of this.listeners) listener(payload)
    return payload
  }

  public async refreshState(): Promise<AppActionResponse> {
    const res = await fetch(`${this.baseUrl}/api/app/state?slim=1`)
    const state = (await res.json()) as StudioAppState
    const payload: AppActionResponse = { ok: res.ok, state }
    for (const listener of this.listeners) listener(payload)
    return payload
  }

  public async openPageInBrowser(page: string): Promise<void> {
    window.location.hash = `#${encodeURIComponent(page)}`
  }

  public onPushPayload(listener: (payload: AppActionResponse) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public destroy(): void {
    this.listeners.clear()
  }
}

export function extractResultPayload(raw: unknown): AppActionResponse | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (obj.structuredContent && typeof obj.structuredContent === 'object') {
    return obj.structuredContent as AppActionResponse
  }
  const content = Array.isArray(obj.content) ? obj.content : []
  for (const item of content) {
    if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
      try {
        return JSON.parse((item as { text: string }).text) as AppActionResponse
      } catch {
        // try next block
      }
    }
  }
  return obj as AppActionResponse
}

export function readEmbeddedSnapshot(): StudioAppState | null {
  const el = document.getElementById('scale-initial-snapshot')
  if (!el?.textContent) return null
  try {
    return JSON.parse(el.textContent) as StudioAppState
  } catch {
    return null
  }
}
