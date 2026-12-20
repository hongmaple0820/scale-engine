// SCALE Engine — Native Desktop Bridge Layer (WinNative MCP + Freefall MCP)
// Typed desktop transport abstraction with safe offline dry-run fallback by default.
// Zero real OS mouse/keyboard side effects unless a live transport is explicitly injected/enabled.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isBrowserActive, type UIANode } from './ComputerControlProtocol.js'

// ============================================================================
// Core Typed Desktop Bridge Contract
// ============================================================================

export interface DesktopScreenBounds {
  x: number
  y: number
  width: number
  height: number
  dpiScale?: number
}

export interface DesktopWindowSummary {
  hwnd?: number
  pid?: number
  startTime?: number
  title: string
  processName: string
  isBrowser: boolean
  foreground: boolean
}

export interface DesktopBridgeProbeResult {
  available: boolean
  bridgeName: string
  mode: 'live' | 'dry-run' | 'mock' | 'unavailable'
  platform: string
  binaryPath?: string
  protocolVersion?: string
  screenBounds: DesktopScreenBounds
  foregroundWindow?: DesktopWindowSummary
  capabilities: string[]
  reason?: string
}

export interface InspectAccessibilityTreeOptions {
  hwnd?: number
  query?: string
  role?: string
  interactiveOnly?: boolean
  maxDepth?: number
  limit?: number
}

export interface AccessibilityTreeSnapshot {
  tableId?: string
  window?: DesktopWindowSummary
  searchMode?: 'com_condition' | 'bfs' | 'bfs_fallback'
  nodes: UIANode[]
  capturedAtMs: number
  observeMs: number
  dryRun: boolean
}

export interface CaptureScreenOptions {
  hwnd?: number
  /** Physical screen crop rectangle `[x, y, width, height]` for 1:1 high-DPI inspection. */
  region?: [number, number, number, number]
  maxWidth?: number
  quality?: number
}

export interface ScreenFrameCapture {
  data: Buffer | string
  mimeType: 'image/jpeg' | 'image/png' | 'application/octet-stream'
  width: number
  height: number
  origin?: [number, number]
  sourceSize?: [number, number]
  scale?: number
  capturedAtMs: number
  observeMs: number
  dryRun: boolean
}

export interface DesktopBridgeAction {
  type:
    | 'click'
    | 'double_click'
    | 'right_click'
    | 'drag'
    | 'type'
    | 'scroll'
    | 'key'
    | 'uia_action'
    | 'focus_window'
    | 'clipboard_set'
    | 'clipboard_get'
    | 'wait_ms'
    | 'act_batch'
  coordinate?: [number, number]
  fromCoordinate?: [number, number]
  toCoordinate?: [number, number]
  text?: string
  html?: string
  delta?: number
  direction?: 'up' | 'down'
  horizontal?: boolean
  keys?: string[]
  shortcut?: string
  tableId?: string
  elementId?: number
  /** Optional accessibility tree path (e.g. macOS `mac_ui_elements` path `"1.3.2"`). */
  elementPath?: string
  /** Optional target application process name (e.g. macOS `mac_window` / `mac_ui_action`). */
  app?: string
  uiaAction?: 'press' | 'focus' | 'set_value'
  expectedRole?: string
  expectedName?: string
  hwnd?: number
  pid?: number
  startTime?: number
  query?: string
  ms?: number
  steps?: DesktopBridgeAction[]
  dragSteps?: number
  foreground?: boolean
  stopOnError?: boolean
  dryRun?: boolean
}

export interface DesktopBridgeActionResult {
  success: boolean
  dryRun: boolean
  dispatchedTool?: string
  dispatchMs: number
  appResponseMs: number
  message?: string
  error?: string
  rawPayload?: unknown
}

export interface IDesktopBridge {
  readonly name: string
  probe(): Promise<DesktopBridgeProbeResult>
  inspectAccessibilityTree(options?: InspectAccessibilityTreeOptions): Promise<AccessibilityTreeSnapshot>
  captureScreen(options?: CaptureScreenOptions): Promise<ScreenFrameCapture>
  executeAction(action: DesktopBridgeAction): Promise<DesktopBridgeActionResult>
  close?(): Promise<void>
}

// ============================================================================
// MCP JSON-RPC 2.0 Transport Interface (Injectable for Live or Offline Tests)
// ============================================================================

export interface McpToolCallResult {
  isError?: boolean
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType?: string }
  >
}

export interface IMcpBridgeTransport {
  readonly kind: 'stdio' | 'injected'
  initialize(protocolVersion?: string): Promise<{
    protocolVersion: string
    serverInfo?: { name: string; version: string }
  }>
  listTools(): Promise<string[]>
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult>
  close(): Promise<void>
}

interface JsonRpcResponseEnvelope {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code: number; message: string }
}

/**
 * Lightweight stdio JSON-RPC 2.0 client for local MCP sidecars (e.g. win_native_mcp.exe / freefall mcp).
 * Only instantiated when callers explicitly pass `enableLive: true`.
 */
export class StdioMcpBridgeTransport implements IMcpBridgeTransport {
  readonly kind = 'stdio' as const
  private readonly command: string
  private readonly args: readonly string[]
  private readonly timeoutMs: number
  private child: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private buffer = ''
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void
      reject: (error: Error) => void
      timer: NodeJS.Timeout
    }
  >()

  constructor(command: string, args: readonly string[] = [], timeoutMs = 10000) {
    this.command = command
    this.args = args
    this.timeoutMs = timeoutMs
  }

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed) {
      return this.child
    }

    const proc = spawn(this.command, [...this.args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    proc.stdout.setEncoding('utf-8')
    proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk
      let newlineIdx = this.buffer.indexOf('\n')
      while (newlineIdx !== -1) {
        const line = this.buffer.slice(0, newlineIdx).trim()
        this.buffer = this.buffer.slice(newlineIdx + 1)
        if (line.length > 0) {
          this.handleResponseLine(line)
        }
        newlineIdx = this.buffer.indexOf('\n')
      }
    })

    proc.on('exit', () => {
      for (const [, waiter] of this.pending) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error(`MCP sidecar "${this.command}" exited unexpectedly`))
      }
      this.pending.clear()
      this.child = null
    })

    this.child = proc
    return proc
  }

  private handleResponseLine(line: string): void {
    let parsed: JsonRpcResponseEnvelope
    try {
      parsed = JSON.parse(line) as JsonRpcResponseEnvelope
    } catch {
      return
    }
    if (typeof parsed.id !== 'number') return
    const waiter = this.pending.get(parsed.id)
    if (!waiter) return

    this.pending.delete(parsed.id)
    clearTimeout(waiter.timer)

    if (parsed.error) {
      waiter.reject(new Error(`MCP RPC error ${parsed.error.code}: ${parsed.error.message}`))
      return
    }
    waiter.resolve(parsed.result)
  }

  private sendRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    const proc = this.ensureProcess()
    const id = this.nextId
    this.nextId += 1

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP RPC timeout after ${this.timeoutMs}ms on method "${method}"`))
      }, this.timeoutMs)

      this.pending.set(id, { resolve, reject, timer })
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params })
      proc.stdin.write(`${payload}\n`, 'utf-8')
    })
  }

  async initialize(protocolVersion = '2025-03-26'): Promise<{
    protocolVersion: string
    serverInfo?: { name: string; version: string }
  }> {
    const res = await this.sendRequest('initialize', { protocolVersion }) as {
      protocolVersion?: string
      serverInfo?: { name: string; version: string }
    }
    return {
      protocolVersion: res?.protocolVersion ?? protocolVersion,
      serverInfo: res?.serverInfo,
    }
  }

  async listTools(): Promise<string[]> {
    const res = await this.sendRequest('tools/list', {}) as {
      tools?: Array<{ name?: string }>
    }
    return (res?.tools ?? [])
      .map((tool) => tool.name)
      .filter((name): name is string => typeof name === 'string')
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    const res = await this.sendRequest('tools/call', { name, arguments: args }) as McpToolCallResult
    return {
      isError: Boolean(res?.isError),
      content: Array.isArray(res?.content) ? res.content : [],
    }
  }

  async close(): Promise<void> {
    for (const [, waiter] of this.pending) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error('MCP bridge transport closed'))
    }
    this.pending.clear()
    if (this.child && !this.child.killed) {
      this.child.kill()
    }
    this.child = null
  }
}

// ============================================================================
// Binary Discovery Helpers
// ============================================================================

export const WIN_NATIVE_BIN_ENV = 'SCALE_WIN_NATIVE_BIN'
export const HUB_WIN_NATIVE_BIN_ENV = 'LOCAL_MCP_HUB_WIN_NATIVE_BIN'

export const WIN_NATIVE_MCP_TOOLS = [
  'system_info',
  'list_windows',
  'ui_elements',
  'ui_action',
  'background_input',
  'screenshot',
  'act',
] as const

export interface DetectBinaryOptions {
  explicitPath?: string
  env?: NodeJS.ProcessEnv
  fileExists?: (candidate: string) => boolean
  candidatePaths?: readonly string[]
}

export function detectWinNativeBinaryPath(options: DetectBinaryOptions = {}): string | undefined {
  const checkExists = options.fileExists ?? existsSync
  const env = options.env ?? process.env
  const candidates: string[] = []

  if (options.explicitPath?.trim()) {
    candidates.push(options.explicitPath.trim())
  }
  const fromEnv = env[WIN_NATIVE_BIN_ENV]?.trim()
  if (fromEnv) {
    candidates.push(fromEnv)
  }
  const fromHubEnv = env[HUB_WIN_NATIVE_BIN_ENV]?.trim()
  if (fromHubEnv) {
    candidates.push(fromHubEnv)
  }
  if (options.candidatePaths) {
    for (const candidate of options.candidatePaths) {
      if (candidate.trim()) candidates.push(candidate.trim())
    }
  }

  for (const candidate of candidates) {
    if (checkExists(candidate)) {
      return candidate
    }
  }
  return undefined
}

// ============================================================================
// WinNativeMcpBridge (Windows UIA + Background WM_* + GDI/WIC Screenshot)
// ============================================================================

export interface WinNativeMcpBridgeOptions {
  binaryPath?: string
  enableLive?: boolean
  transport?: IMcpBridgeTransport
  defaultScreenBounds?: DesktopScreenBounds
  defaultWindow?: DesktopWindowSummary
  env?: NodeJS.ProcessEnv
  fileExists?: (candidate: string) => boolean
  timeoutMs?: number
}

const DEFAULT_DESKTOP_BOUNDS: DesktopScreenBounds = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  dpiScale: 1,
}

function parseFirstTextJson(result: McpToolCallResult): Record<string, unknown> | null {
  for (const item of result.content) {
    if (item.type === 'text') {
      try {
        const parsed = JSON.parse(item.text) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
      } catch {
        return null
      }
    }
  }
  return null
}

function parseRawUiaNode(raw: Record<string, unknown>, fallbackIndex: number): UIANode {
  const rawRect = raw.rect ?? raw.bounds
  let x = 0
  let y = 0
  let width = 0
  let height = 0
  if (Array.isArray(rawRect) && rawRect.length >= 4) {
    // win-native-mcp v0.2.0 Rust sidecar emits `rect: [x, y, w, h]`
    x = typeof rawRect[0] === 'number' ? rawRect[0] : 0
    y = typeof rawRect[1] === 'number' ? rawRect[1] : 0
    width = typeof rawRect[2] === 'number' ? rawRect[2] : 0
    height = typeof rawRect[3] === 'number' ? rawRect[3] : 0
  } else if (rawRect && typeof rawRect === 'object') {
    const rect = rawRect as Record<string, unknown>
    x = typeof rect.x === 'number' ? rect.x : typeof rect.left === 'number' ? rect.left : 0
    y = typeof rect.y === 'number' ? rect.y : typeof rect.top === 'number' ? rect.top : 0
    width = typeof rect.width === 'number'
      ? rect.width
      : typeof rect.right === 'number'
        ? Math.max(0, rect.right - x)
        : 0
    height = typeof rect.height === 'number'
      ? rect.height
      : typeof rect.bottom === 'number'
        ? Math.max(0, rect.bottom - y)
        : 0
  }

  const role = typeof raw.role === 'string' ? raw.role : 'unknown'
  const name = typeof raw.name === 'string' ? raw.name : ''
  const isPassword = Boolean(raw.is_password ?? raw.isPassword)

  return {
    id: typeof raw.id === 'number' || typeof raw.id === 'string'
      ? raw.id
      : typeof raw.element_id === 'number'
        ? raw.element_id
        : fallbackIndex + 1,
    role,
    name,
    automationId: typeof raw.automation_id === 'string'
      ? raw.automation_id
      : typeof raw.automationId === 'string'
        ? raw.automationId
        : undefined,
    // Password isolation: never propagate raw password field values
    value: !isPassword && typeof raw.value === 'string' ? raw.value : undefined,
    isPassword,
    interactive: typeof raw.interactive === 'boolean' ? raw.interactive : true,
    bounds: { x, y, width, height },
  }
}

export class WinNativeMcpBridge implements IDesktopBridge {
  readonly name = 'win-native-mcp'
  private readonly enableLive: boolean
  private readonly binaryPath?: string
  private readonly defaultScreenBounds: DesktopScreenBounds
  private readonly defaultWindow?: DesktopWindowSummary
  private readonly timeoutMs: number
  private transport: IMcpBridgeTransport | null
  private initialized = false
  private lastWindow: DesktopWindowSummary | undefined

  constructor(options: WinNativeMcpBridgeOptions = {}) {
    this.enableLive = Boolean(options.enableLive)
    this.binaryPath = detectWinNativeBinaryPath({
      explicitPath: options.binaryPath,
      env: options.env,
      fileExists: options.fileExists,
    })
    this.defaultScreenBounds = options.defaultScreenBounds
      ? { ...options.defaultScreenBounds }
      : { ...DEFAULT_DESKTOP_BOUNDS }
    this.defaultWindow = options.defaultWindow
    this.lastWindow = options.defaultWindow
    this.timeoutMs = options.timeoutMs ?? 10000
    this.transport = options.transport ?? null
  }

  getDetectedBinaryPath(): string | undefined {
    return this.binaryPath
  }

  isLiveEnabled(): boolean {
    return Boolean(this.transport) || (this.enableLive && Boolean(this.binaryPath))
  }

  private getActiveTransport(): IMcpBridgeTransport | null {
    if (this.transport) {
      return this.transport
    }
    if (this.enableLive && this.binaryPath) {
      this.transport = new StdioMcpBridgeTransport(this.binaryPath, [], this.timeoutMs)
      return this.transport
    }
    return null
  }

  private async ensureInitialized(transport: IMcpBridgeTransport): Promise<string> {
    if (this.initialized) return '2025-03-26'
    const init = await transport.initialize('2025-03-26')
    this.initialized = true
    return init.protocolVersion
  }

  async probe(): Promise<DesktopBridgeProbeResult> {
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) {
      return {
        available: true,
        bridgeName: this.name,
        mode: 'dry-run',
        platform: process.platform,
        binaryPath: this.binaryPath,
        screenBounds: { ...this.defaultScreenBounds },
        foregroundWindow: this.defaultWindow,
        capabilities: [...WIN_NATIVE_MCP_TOOLS],
        reason: this.binaryPath
          ? 'Live mode disabled; running in safe dry-run mode (zero OS input side effects)'
          : 'win_native_mcp.exe not detected; falling back cleanly to safe dry-run mode',
      }
    }

    const protocolVersion = await this.ensureInitialized(activeTransport)
    const tools = await activeTransport.listTools()
    const infoResult = await activeTransport.callTool('system_info', {})
    const infoJson = parseFirstTextJson(infoResult)

    const rawVScreen = infoJson?.virtual_screen
    const monitors = Array.isArray(infoJson?.monitors) ? (infoJson?.monitors as Array<Record<string, unknown>>) : []
    const primaryMon = monitors.find((m) => m.primary === true) ?? monitors[0]
    const primaryScale = typeof primaryMon?.scale === 'number'
      ? primaryMon.scale
      : typeof primaryMon?.dpi_scale === 'number'
        ? primaryMon.dpi_scale
        : undefined
    let screenBounds: DesktopScreenBounds
    if (Array.isArray(rawVScreen) && rawVScreen.length >= 4) {
      // win-native-mcp v0.2.0 Rust sidecar emits `virtual_screen: [x, y, width, height]`
      screenBounds = {
        x: typeof rawVScreen[0] === 'number' ? rawVScreen[0] : this.defaultScreenBounds.x,
        y: typeof rawVScreen[1] === 'number' ? rawVScreen[1] : this.defaultScreenBounds.y,
        width: typeof rawVScreen[2] === 'number' ? rawVScreen[2] : this.defaultScreenBounds.width,
        height: typeof rawVScreen[3] === 'number' ? rawVScreen[3] : this.defaultScreenBounds.height,
        dpiScale: primaryScale ?? 1,
      }
    } else {
      const virtualScreen = rawVScreen as Record<string, unknown> | undefined
      screenBounds = {
        x: typeof virtualScreen?.x === 'number' ? virtualScreen.x : this.defaultScreenBounds.x,
        y: typeof virtualScreen?.y === 'number' ? virtualScreen.y : this.defaultScreenBounds.y,
        width: typeof virtualScreen?.width === 'number' ? virtualScreen.width : this.defaultScreenBounds.width,
        height: typeof virtualScreen?.height === 'number' ? virtualScreen.height : this.defaultScreenBounds.height,
        dpiScale: typeof virtualScreen?.dpi_scale === 'number' ? virtualScreen.dpi_scale : (primaryScale ?? 1),
      }
    }

    const fg = infoJson?.foreground_window as Record<string, unknown> | undefined
    const foregroundWindow: DesktopWindowSummary | undefined = fg
      ? {
          hwnd: typeof fg.hwnd === 'number' ? fg.hwnd : undefined,
          pid: typeof fg.pid === 'number' ? fg.pid : undefined,
          startTime: typeof fg.start_time === 'number' ? fg.start_time : undefined,
          title: typeof fg.title === 'string' ? fg.title : '',
          processName: typeof fg.process_name === 'string' ? fg.process_name : '',
          isBrowser: isBrowserActive({ activeAppName: typeof fg.process_name === 'string' ? fg.process_name : '' }),
          foreground: true,
        }
      : this.defaultWindow

    if (foregroundWindow) {
      this.lastWindow = foregroundWindow
    }

    return {
      available: true,
      bridgeName: this.name,
      mode: activeTransport.kind === 'injected' ? 'mock' : 'live',
      platform: process.platform,
      binaryPath: this.binaryPath,
      protocolVersion,
      screenBounds,
      foregroundWindow,
      capabilities: tools.length > 0 ? tools : [...WIN_NATIVE_MCP_TOOLS],
    }
  }

  async inspectAccessibilityTree(
    options: InspectAccessibilityTreeOptions = {}
  ): Promise<AccessibilityTreeSnapshot> {
    const start = Date.now()
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) {
      return {
        tableId: 'dry-run-uia-table',
        window: this.lastWindow,
        nodes: [],
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }

    await this.ensureInitialized(activeTransport)
    const args: Record<string, unknown> = {}
    if (options.hwnd !== undefined) args.hwnd = options.hwnd
    if (options.query !== undefined) args.query = options.query
    if (options.role !== undefined) args.role = options.role
    if (options.interactiveOnly !== undefined) args.interactive_only = options.interactiveOnly
    if (options.maxDepth !== undefined) args.max_depth = options.maxDepth
    if (options.limit !== undefined) args.limit = options.limit

    const result = await activeTransport.callTool('ui_elements', args)
    const parsed = parseFirstTextJson(result)
    const rawElements = Array.isArray(parsed?.elements)
      ? (parsed.elements as Array<Record<string, unknown>>)
      : []

    const nodes = rawElements.map((item, idx) => parseRawUiaNode(item, idx))
    const winRaw = parsed?.window as Record<string, unknown> | undefined
    const windowSummary: DesktopWindowSummary | undefined = winRaw
      ? {
          hwnd: typeof winRaw.hwnd === 'number' ? winRaw.hwnd : undefined,
          pid: typeof winRaw.pid === 'number' ? winRaw.pid : undefined,
          startTime: typeof winRaw.start_time === 'number' ? winRaw.start_time : undefined,
          title: typeof winRaw.title === 'string' ? winRaw.title : '',
          processName: typeof winRaw.process_name === 'string' ? winRaw.process_name : '',
          isBrowser: isBrowserActive({ activeAppName: typeof winRaw.process_name === 'string' ? winRaw.process_name : '' }),
          foreground: Boolean(winRaw.foreground ?? true),
        }
      : typeof parsed?.hwnd === 'number'
        ? {
            hwnd: parsed.hwnd,
            pid: typeof parsed.pid === 'number' ? parsed.pid : this.lastWindow?.pid,
            startTime: typeof parsed.start_time === 'number' ? parsed.start_time : this.lastWindow?.startTime,
            title: this.lastWindow?.title ?? '',
            processName: this.lastWindow?.processName ?? '',
            isBrowser: this.lastWindow?.isBrowser ?? false,
            foreground: true,
          }
        : this.lastWindow

    if (windowSummary) {
      this.lastWindow = windowSummary
    }

    const searchModeRaw = parsed?.search_mode
    const searchMode = searchModeRaw === 'com_condition' || searchModeRaw === 'bfs' || searchModeRaw === 'bfs_fallback'
      ? searchModeRaw
      : undefined

    return {
      tableId: typeof parsed?.table_id === 'string' ? parsed.table_id : undefined,
      window: windowSummary,
      ...(searchMode ? { searchMode } : {}),
      nodes,
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  async captureScreen(options: CaptureScreenOptions = {}): Promise<ScreenFrameCapture> {
    const start = Date.now()
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) {
      return {
        data: Buffer.from('dry-run-frame:win-native-mcp', 'utf-8'),
        mimeType: 'application/octet-stream',
        width: options.region ? options.region[2] : this.defaultScreenBounds.width,
        height: options.region ? options.region[3] : this.defaultScreenBounds.height,
        ...(options.region ? { origin: [options.region[0], options.region[1]] as [number, number], scale: 1 } : {}),
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }

    await this.ensureInitialized(activeTransport)
    const args: Record<string, unknown> = {}
    if (options.hwnd !== undefined) args.hwnd = options.hwnd
    if (options.region !== undefined) args.region = options.region
    if (options.maxWidth !== undefined) args.max_width = options.maxWidth
    if (options.quality !== undefined) args.quality = options.quality

    const result = await activeTransport.callTool('screenshot', args)
    const imageItem = result.content.find((item) => item.type === 'image')
    const meta = parseFirstTextJson(result)
    const originRaw = Array.isArray(meta?.origin) && meta.origin.length >= 2
      ? [Number(meta.origin[0]) || 0, Number(meta.origin[1]) || 0] as [number, number]
      : undefined
    const sourceSizeRaw = Array.isArray(meta?.source_size) && meta.source_size.length >= 2
      ? [Number(meta.source_size[0]) || 0, Number(meta.source_size[1]) || 0] as [number, number]
      : undefined

    return {
      data: imageItem && imageItem.type === 'image' ? imageItem.data : '',
      mimeType: imageItem && imageItem.type === 'image' && imageItem.mimeType === 'image/png'
        ? 'image/png'
        : 'image/jpeg',
      width: typeof meta?.width === 'number' ? meta.width : this.defaultScreenBounds.width,
      height: typeof meta?.height === 'number' ? meta.height : this.defaultScreenBounds.height,
      ...(originRaw ? { origin: originRaw } : {}),
      ...(sourceSizeRaw ? { sourceSize: sourceSizeRaw } : {}),
      ...(typeof meta?.scale === 'number' ? { scale: meta.scale } : {}),
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  private toWinNativeActStep(step: DesktopBridgeAction): Record<string, unknown> {
    switch (step.type) {
      case 'focus_window':
        return {
          type: 'focus_window',
          ...(step.hwnd !== undefined ? { hwnd: step.hwnd } : {}),
          ...(step.query ? { query: step.query } : {}),
        }
      case 'click':
        return { type: 'click', x: step.coordinate?.[0] ?? 0, y: step.coordinate?.[1] ?? 0, button: 'left', clicks: 1 }
      case 'double_click':
        return { type: 'double_click', x: step.coordinate?.[0] ?? 0, y: step.coordinate?.[1] ?? 0 }
      case 'right_click':
        return { type: 'right_click', x: step.coordinate?.[0] ?? 0, y: step.coordinate?.[1] ?? 0 }
      case 'drag':
        return {
          type: 'drag',
          from_x: step.fromCoordinate?.[0] ?? step.coordinate?.[0] ?? 0,
          from_y: step.fromCoordinate?.[1] ?? step.coordinate?.[1] ?? 0,
          to_x: step.toCoordinate?.[0] ?? 0,
          to_y: step.toCoordinate?.[1] ?? 0,
          ...(step.dragSteps !== undefined ? { steps: step.dragSteps } : {}),
        }
      case 'scroll':
        return {
          type: 'wheel',
          delta: step.delta ?? (step.direction === 'up' ? 3 : -3),
          ...(step.coordinate ? { x: step.coordinate[0], y: step.coordinate[1] } : {}),
          ...(step.horizontal ? { horizontal: true } : {}),
        }
      case 'type':
        return { type: 'type', text: step.text ?? '' }
      case 'key':
        return { type: 'shortcut', keys: step.shortcut ?? step.keys?.join('+') ?? '' }
      case 'clipboard_set':
        return {
          type: 'clipboard_set',
          ...(step.text !== undefined ? { text: step.text } : {}),
          ...(step.html !== undefined ? { html: step.html } : {}),
        }
      case 'clipboard_get':
        return { type: 'clipboard_get' }
      case 'wait_ms':
        return { type: 'wait_ms', ms: step.ms ?? 100 }
      case 'uia_action':
        return {
          type: 'ui_action',
          table_id: step.tableId ?? '',
          element_id: step.elementId ?? 1,
          op: step.uiaAction ?? 'press',
          ...(step.text !== undefined ? { value: step.text } : {}),
          ...(step.expectedRole ? { expected_role: step.expectedRole } : {}),
          ...(step.expectedName ? { expected_name: step.expectedName } : {}),
        }
      default:
        return { type: 'wait_ms', ms: 0 }
    }
  }

  private requiresActTool(action: DesktopBridgeAction): boolean {
    if (action.foreground) return true
    if (
      action.type === 'act_batch' ||
      action.type === 'double_click' ||
      action.type === 'drag' ||
      action.type === 'focus_window' ||
      action.type === 'clipboard_set' ||
      action.type === 'clipboard_get' ||
      action.type === 'wait_ms'
    ) {
      return true
    }
    if (action.type === 'key') {
      const expr = (action.shortcut ?? action.keys?.join('+') ?? '').trim()
      if (expr.includes('+')) return true
    }
    return false
  }

  async executeAction(action: DesktopBridgeAction): Promise<DesktopBridgeActionResult> {
    const dispatchStart = Date.now()
    const activeTransport = this.getActiveTransport()
    const isUiaAction = action.type === 'uia_action' && !action.foreground
    const useAct = this.requiresActTool(action)
    const targetTool = useAct ? 'act' : isUiaAction ? 'ui_action' : 'background_input'

    if (!activeTransport || action.dryRun === true) {
      return {
        success: true,
        dryRun: true,
        dispatchedTool: targetTool,
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        message: `[dry-run] Would call ${targetTool} for action "${action.type}"`,
      }
    }

    await this.ensureInitialized(activeTransport)

    let toolArgs: Record<string, unknown>
    if (useAct) {
      const stepList = action.type === 'act_batch'
        ? (action.steps ?? []).map((s) => this.toWinNativeActStep(s))
        : [this.toWinNativeActStep(action)]
      toolArgs = {
        actions: stepList,
        dry_run: false,
        stop_on_error: action.stopOnError ?? true,
      }
    } else if (isUiaAction) {
      toolArgs = {
        table_id: action.tableId ?? '',
        element_id: action.elementId ?? 1,
        action: action.uiaAction ?? 'press',
        ...(action.text !== undefined ? { value: action.text } : {}),
        ...(action.expectedRole !== undefined ? { expected_role: action.expectedRole } : {}),
        ...(action.expectedName !== undefined ? { expected_name: action.expectedName } : {}),
        dry_run: false,
      }
    } else {
      const mappedAction = action.type === 'scroll' ? 'wheel' : action.type
      toolArgs = {
        hwnd: action.hwnd ?? this.lastWindow?.hwnd ?? 0,
        pid: action.pid ?? this.lastWindow?.pid ?? 0,
        start_time: action.startTime ?? this.lastWindow?.startTime ?? 0,
        action: mappedAction,
        ...(action.coordinate ? { x: action.coordinate[0], y: action.coordinate[1] } : {}),
        ...(action.delta !== undefined ? { delta: action.delta } : {}),
        ...(action.text !== undefined ? { text: action.text } : {}),
        ...(action.shortcut !== undefined
          ? { key: action.shortcut }
          : action.keys && action.keys.length > 0
            ? { key: action.keys.join('+') }
            : {}),
        dry_run: false,
      }
    }

    const dispatchMs = Date.now() - dispatchStart
    const responseStart = Date.now()
    const res = await activeTransport.callTool(targetTool, toolArgs)
    const appResponseMs = Date.now() - responseStart
    const parsed = parseFirstTextJson(res)

    if (res.isError) {
      const errMsg = typeof parsed?.error === 'string'
        ? parsed.error
        : res.content.find((c) => c.type === 'text')?.text ?? `${targetTool} failed`
      return {
        success: false,
        dryRun: false,
        dispatchedTool: targetTool,
        dispatchMs,
        appResponseMs,
        error: errMsg,
        rawPayload: parsed,
      }
    }

    return {
      success: true,
      dryRun: false,
      dispatchedTool: targetTool,
      dispatchMs,
      appResponseMs,
      message: `${targetTool} executed`,
      rawPayload: parsed,
    }
  }

  async close(): Promise<void> {
    if (this.transport) {
      await this.transport.close()
      this.initialized = false
    }
  }
}

// ============================================================================
// FreefallMcpBridge (macOS / Linux `freefall mcp` Adapter Descriptor & Bridge)
// ============================================================================

export interface FreefallMcpAdapterDescriptor {
  readonly id: 'freefall-mcp'
  readonly command: string
  readonly args: readonly string[]
  readonly supportedPlatforms: readonly ('darwin' | 'linux' | 'win32')[]
  readonly modes: readonly ('dry-run' | 'background' | 'drive' | 'guide')[]
  readonly tools: readonly string[]
}

export const FREEFALL_MCP_DESCRIPTOR: FreefallMcpAdapterDescriptor = {
  id: 'freefall-mcp',
  command: 'freefall',
  args: ['mcp'],
  supportedPlatforms: ['darwin', 'linux', 'win32'],
  modes: ['dry-run', 'background', 'drive', 'guide'],
  tools: [
    'freefall_observe',
    'freefall_run_task',
    'freefall_task_status',
    'freefall_tasks',
    'freefall_act',
    'freefall_decide',
    'freefall_point',
    'freefall_stop',
    'freefall_set_mode',
  ],
}

export interface FreefallMcpBridgeOptions {
  command?: string
  args?: readonly string[]
  mode?: 'dry-run' | 'background' | 'drive' | 'guide'
  enableLive?: boolean
  transport?: IMcpBridgeTransport
  defaultScreenBounds?: DesktopScreenBounds
  defaultWindow?: DesktopWindowSummary
  timeoutMs?: number
}

function formatFreefallCommandLine(action: DesktopBridgeAction): string {
  switch (action.type) {
    case 'click': {
      const [x, y] = action.coordinate ?? [0, 0]
      return `click ${x} ${y}`
    }
    case 'double_click': {
      const [x, y] = action.coordinate ?? [0, 0]
      return `double_click ${x} ${y}`
    }
    case 'right_click': {
      const [x, y] = action.coordinate ?? [0, 0]
      return `right_click ${x} ${y}`
    }
    case 'drag': {
      const [fx, fy] = action.fromCoordinate ?? action.coordinate ?? [0, 0]
      const [tx, ty] = action.toCoordinate ?? [fx, fy]
      return `drag ${fx} ${fy} ${tx} ${ty}`
    }
    case 'type': {
      const escaped = (action.text ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      return `type "${escaped}"`
    }
    case 'scroll': {
      const [x, y] = action.coordinate ?? [0, 0]
      const dy = action.delta ?? (action.direction === 'up' ? 3 : -3)
      return `scroll ${x} ${y} 0 ${dy}`
    }
    case 'key': {
      const keyExpr = action.shortcut ?? action.keys?.join('+') ?? ''
      return `press ${keyExpr}`
    }
    case 'uia_action': {
      const num = action.elementId ?? 1
      if (action.uiaAction === 'focus') return `focus #${num}`
      if (action.uiaAction === 'set_value') {
        const escaped = (action.text ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        return `type #${num} "${escaped}"`
      }
      return `press #${num}`
    }
    case 'focus_window':
      return `focus_window ${action.query ?? action.hwnd ?? ''}`.trim()
    case 'clipboard_set':
      return `clipboard_set ${action.html ? 'html' : 'text'}`
    case 'clipboard_get':
      return 'clipboard_get'
    case 'wait_ms':
      return `wait ${action.ms ?? 100}`
    case 'act_batch':
      return (action.steps ?? []).map((s) => formatFreefallCommandLine(s)).join('\n')
  }
}

export class FreefallMcpBridge implements IDesktopBridge {
  readonly name = 'freefall-mcp'
  readonly descriptor: FreefallMcpAdapterDescriptor
  private readonly command: string
  private readonly args: readonly string[]
  private readonly mode: 'dry-run' | 'background' | 'drive' | 'guide'
  private readonly enableLive: boolean
  private readonly defaultScreenBounds: DesktopScreenBounds
  private readonly defaultWindow?: DesktopWindowSummary
  private readonly timeoutMs: number
  private transport: IMcpBridgeTransport | null
  private initialized = false

  constructor(options: FreefallMcpBridgeOptions = {}) {
    this.command = options.command ?? FREEFALL_MCP_DESCRIPTOR.command
    this.args = options.args ?? FREEFALL_MCP_DESCRIPTOR.args
    this.mode = options.mode ?? 'dry-run'
    this.enableLive = Boolean(options.enableLive)
    this.defaultScreenBounds = options.defaultScreenBounds
      ? { ...options.defaultScreenBounds }
      : { ...DEFAULT_DESKTOP_BOUNDS }
    this.defaultWindow = options.defaultWindow
    this.timeoutMs = options.timeoutMs ?? 10000
    this.transport = options.transport ?? null
    this.descriptor = {
      ...FREEFALL_MCP_DESCRIPTOR,
      command: this.command,
      args: [...this.args],
    }
  }

  private getActiveTransport(): IMcpBridgeTransport | null {
    if (this.transport) return this.transport
    if (this.enableLive) {
      this.transport = new StdioMcpBridgeTransport(this.command, this.args, this.timeoutMs)
      return this.transport
    }
    return null
  }

  private async ensureInitialized(transport: IMcpBridgeTransport): Promise<string> {
    if (this.initialized) return '2025-03-26'
    const init = await transport.initialize('2025-03-26')
    this.initialized = true
    return init.protocolVersion
  }

  async probe(): Promise<DesktopBridgeProbeResult> {
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) {
      return {
        available: true,
        bridgeName: this.name,
        mode: 'dry-run',
        platform: process.platform,
        binaryPath: this.command,
        screenBounds: { ...this.defaultScreenBounds },
        foregroundWindow: this.defaultWindow,
        capabilities: [...this.descriptor.tools],
        reason: `Freefall MCP adapter ready in safe ${this.mode} mode (command: ${this.command} ${this.args.join(' ')})`,
      }
    }

    const protocolVersion = await this.ensureInitialized(activeTransport)
    const tools = await activeTransport.listTools()
    return {
      available: true,
      bridgeName: this.name,
      mode: activeTransport.kind === 'injected' ? 'mock' : 'live',
      platform: process.platform,
      binaryPath: this.command,
      protocolVersion,
      screenBounds: { ...this.defaultScreenBounds },
      foregroundWindow: this.defaultWindow,
      capabilities: tools.length > 0 ? tools : [...this.descriptor.tools],
    }
  }

  async inspectAccessibilityTree(): Promise<AccessibilityTreeSnapshot> {
    const start = Date.now()
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) {
      return {
        tableId: 'dry-run-freefall-a11y',
        window: this.defaultWindow,
        nodes: [],
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }

    await this.ensureInitialized(activeTransport)
    const res = await activeTransport.callTool('freefall_observe', { include_accessibility: true })
    const parsed = parseFirstTextJson(res)
    const rawElements = Array.isArray(parsed?.elements)
      ? (parsed.elements as Array<Record<string, unknown>>)
      : []

    return {
      tableId: typeof parsed?.table_id === 'string' ? parsed.table_id : undefined,
      window: this.defaultWindow,
      nodes: rawElements.map((item, idx) => parseRawUiaNode(item, idx)),
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  async captureScreen(): Promise<ScreenFrameCapture> {
    const start = Date.now()
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) {
      return {
        data: Buffer.from('dry-run-frame:freefall-mcp', 'utf-8'),
        mimeType: 'application/octet-stream',
        width: this.defaultScreenBounds.width,
        height: this.defaultScreenBounds.height,
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }

    await this.ensureInitialized(activeTransport)
    const res = await activeTransport.callTool('freefall_observe', {})
    const imageItem = res.content.find((item) => item.type === 'image')
    const meta = parseFirstTextJson(res)

    return {
      data: imageItem && imageItem.type === 'image' ? imageItem.data : '',
      mimeType: imageItem && imageItem.type === 'image' && imageItem.mimeType === 'image/png'
        ? 'image/png'
        : 'image/jpeg',
      width: typeof meta?.width === 'number' ? meta.width : this.defaultScreenBounds.width,
      height: typeof meta?.height === 'number' ? meta.height : this.defaultScreenBounds.height,
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  async executeAction(action: DesktopBridgeAction): Promise<DesktopBridgeActionResult> {
    const dispatchStart = Date.now()
    const commandLine = formatFreefallCommandLine(action)
    const activeTransport = this.getActiveTransport()

    if (!activeTransport || action.dryRun === true || this.mode === 'dry-run' || this.mode === 'guide') {
      return {
        success: true,
        dryRun: true,
        dispatchedTool: 'freefall_act',
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        message: `[dry-run] freefall_act: ${commandLine}`,
      }
    }

    await this.ensureInitialized(activeTransport)
    const dispatchMs = Date.now() - dispatchStart
    const responseStart = Date.now()
    const res = await activeTransport.callTool('freefall_act', { commands: commandLine })
    const appResponseMs = Date.now() - responseStart
    const parsed = parseFirstTextJson(res)

    if (res.isError) {
      const errMsg = typeof parsed?.error === 'string'
        ? parsed.error
        : res.content.find((c) => c.type === 'text')?.text ?? 'freefall_act failed'
      return {
        success: false,
        dryRun: false,
        dispatchedTool: 'freefall_act',
        dispatchMs,
        appResponseMs,
        error: errMsg,
        rawPayload: parsed,
      }
    }

    return {
      success: true,
      dryRun: false,
      dispatchedTool: 'freefall_act',
      dispatchMs,
      appResponseMs,
      message: `freefall_act executed: ${commandLine}`,
      rawPayload: parsed,
    }
  }

  async stop(): Promise<boolean> {
    const activeTransport = this.getActiveTransport()
    if (!activeTransport) return true
    await this.ensureInitialized(activeTransport)
    const res = await activeTransport.callTool('freefall_stop', {})
    return !res.isError
  }

  async close(): Promise<void> {
    if (this.transport) {
      await this.transport.close()
      this.initialized = false
    }
  }
}
