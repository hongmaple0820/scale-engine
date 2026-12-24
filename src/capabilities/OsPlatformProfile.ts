// SCALE Engine — Cross-OS Desktop Control & Workflow Adaptation Layer
// Synthesizes best practices from Freefall (macOS/Windows/Linux multi-client safety & protocol)
// and Local MCP Hub (WinNative Rust sidecar, native macOS JXA/AX, cross-platform shell/path adaptation).

import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { externalCommandExists } from '../core/ExternalCommand.js'
import {
  FreefallMcpBridge,
  WinNativeMcpBridge,
  detectWinNativeBinaryPath,
  type AccessibilityTreeSnapshot,
  type CaptureScreenOptions,
  type DesktopBridgeAction,
  type DesktopBridgeActionResult,
  type DesktopBridgeProbeResult,
  type DesktopScreenBounds,
  type DesktopWindowSummary,
  type IDesktopBridge,
  type IMcpBridgeTransport,
  type InspectAccessibilityTreeOptions,
  type ScreenFrameCapture,
} from './WinNativeBridge.js'
import { isBrowserActive, type UIANode } from './ComputerControlProtocol.js'

// ============================================================================
// 1. Unified Cross-OS Workflow Profile (Windows / macOS / Linux + WSL)
// ============================================================================

export type HostOsKind = 'windows' | 'macos' | 'linux'
export type LinuxDisplayServer = 'wayland' | 'x11' | 'headless'
export type OsDisplayServer = 'win32-dwm' | 'quartz' | LinuxDisplayServer
export type DesktopBridgeKind = 'win-native-mcp' | 'mac-native' | 'linux-desktop' | 'freefall-mcp'

export interface OsWorkflowProfile {
  os: HostOsKind
  nodePlatform: NodeJS.Platform
  label: string
  isWsl: boolean
  displayServer: OsDisplayServer
  primaryModifier: 'cmd' | 'ctrl'
  exeSuffix: '.exe' | ''
  defaultShell: string
  supportedShells: string[]
  openUrlCommand: string
  clipboardTools: string[]
  preferredDesktopBridge: DesktopBridgeKind
  fallbackBridges: DesktopBridgeKind[]
  accessibilityBackend: string
  captureBackend: string
  permissionChecklist: string[]
}

export interface OsControlReadinessReport {
  ok: boolean
  ready: boolean
  os: HostOsKind
  displayServer: OsDisplayServer
  recommendedBridge: DesktopBridgeKind
  availableBackends: string[]
  missingPrereqs: string[]
  nextActions: string[]
  profile: OsWorkflowProfile
}

export interface OsDetectOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  osRelease?: string
  commandExists?: (cmd: string) => boolean
  fileExists?: (p: string) => boolean
  winNativeBinaryPath?: string
}

export function resolveHostOs(platform: NodeJS.Platform = process.platform): HostOsKind {
  if (platform === 'win32') return 'windows'
  if (platform === 'darwin') return 'macos'
  return 'linux'
}

export function isWslEnvironment(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  osRelease: string = os.release(),
): boolean {
  if (platform !== 'linux') return false
  return Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP || /microsoft|wsl/i.test(osRelease))
}

export function detectLinuxDisplayServer(env: NodeJS.ProcessEnv = process.env): LinuxDisplayServer {
  const sessionType = (env.XDG_SESSION_TYPE ?? '').trim().toLowerCase()
  if (sessionType === 'wayland' || Boolean(env.WAYLAND_DISPLAY?.trim())) return 'wayland'
  if (sessionType === 'x11' || Boolean(env.DISPLAY?.trim())) return 'x11'
  return 'headless'
}

export function exeNameForPlatform(base: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${base}.exe` : base
}

/**
 * Returns a complete cross-OS workflow & desktop-control profile for Windows, macOS, or Linux.
 */
export function getOsWorkflowProfile(options: OsDetectOptions = {}): OsWorkflowProfile {
  const nodePlatform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const hostOs = resolveHostOs(nodePlatform)
  const wsl = isWslEnvironment(nodePlatform, env, options.osRelease)

  if (hostOs === 'windows') {
    return {
      os: 'windows',
      nodePlatform,
      label: 'Windows',
      isWsl: false,
      displayServer: 'win32-dwm',
      primaryModifier: 'ctrl',
      exeSuffix: '.exe',
      defaultShell: 'powershell',
      supportedShells: ['powershell', 'cmd'],
      openUrlCommand: 'cmd /c start ""',
      clipboardTools: ['Win32 CF_UNICODETEXT + CF_HTML (win_native_act)', 'powershell Set-Clipboard/Get-Clipboard'],
      preferredDesktopBridge: 'win-native-mcp',
      fallbackBridges: ['freefall-mcp'],
      accessibilityBackend: 'Win32 UI Automation (COM PropertyCondition + BFS + password isolation)',
      captureBackend: 'Win32 WIC/GDI (PrintWindow + BitBlt + 1:1 region crop)',
      permissionChecklist: [
        '确保 win-native-mcp.exe 已构建或配置 SCALE_WIN_NATIVE_BIN / LOCAL_MCP_HUB_WIN_NATIVE_BIN',
        '控制管理员权限窗口时需同级权限（Windows UIPI 隔离限制）',
        '多步前台键鼠操作前申请 gui:desktop 互斥租约，后台查询优先使用 ui_elements / ui_action / background_input',
      ],
    }
  }

  if (hostOs === 'macos') {
    return {
      os: 'macos',
      nodePlatform,
      label: 'macOS',
      isWsl: false,
      displayServer: 'quartz',
      primaryModifier: 'cmd',
      exeSuffix: '',
      defaultShell: 'zsh',
      supportedShells: ['zsh', 'bash', 'sh'],
      openUrlCommand: 'open',
      clipboardTools: ['pbcopy / pbpaste', 'JXA NSPasteboard (HTML/UTF-8)'],
      preferredDesktopBridge: 'mac-native',
      fallbackBridges: ['freefall-mcp'],
      accessibilityBackend: 'AXUIElement via osascript/JXA + CoreGraphics (AXSecureTextField isolation)',
      captureBackend: 'screencapture + sips (Quartz Retina + region crop)',
      permissionChecklist: [
        '系统设置 → 隐私与安全性 → 辅助功能（Accessibility）：放行宿主终端或 node 二进制',
        '系统设置 → 隐私与安全性 → 屏幕录制（Screen Recording）：授权截图与视觉感知',
        '系统设置 → 隐私与安全性 → 自动化（Automation）：允许控制 System Events 与目标应用',
      ],
    }
  }

  const displayServer = detectLinuxDisplayServer(env)
  return {
    os: 'linux',
    nodePlatform,
    label: wsl ? 'Linux (WSL)' : 'Linux',
    isWsl: wsl,
    displayServer,
    primaryModifier: 'ctrl',
    exeSuffix: '',
    defaultShell: 'bash',
    supportedShells: ['bash', 'zsh', 'sh'],
    openUrlCommand: wsl ? 'wslview' : 'xdg-open',
    clipboardTools: displayServer === 'wayland' ? ['wl-copy / wl-paste'] : ['xclip / xsel'],
    preferredDesktopBridge: 'linux-desktop',
    fallbackBridges: ['freefall-mcp'],
    accessibilityBackend: 'AT-SPI2 (D-Bus) + password-text role isolation',
    captureBackend: displayServer === 'wayland'
      ? 'xdg-desktop-portal ScreenCast / PipeWire / grim'
      : 'X11 / scrot / import',
    permissionChecklist: displayServer === 'wayland'
      ? [
          'Wayland 会话需启用 xdg-desktop-portal RemoteDesktop / ScreenCast 授权',
          '建议安装 freefall 或 wtype / ydotool + grim + wl-clipboard 作为本地执行后端',
          '确保 AT-SPI2 辅助功能总线（org.a11y.Bus）已开启',
        ]
      : displayServer === 'x11'
        ? [
            '确认 DISPLAY 环境变量有效且当前用户具备 X11 窗口访问权限',
            '建议安装 xdotool + scrot + xclip 或 freefall',
            '开启 AT-SPI2 辅助功能树以支持无坐标控件操作',
          ]
        : [
            '当前为无图形界面（headless）会话：仅可使用浏览器无头 Playwright/CDP 或 CLI 终端工具',
            '如需桌面 GUI 自动化，请在 X11 (DISPLAY) / Wayland (WAYLAND_DISPLAY) 或 Xvfb 会话中运行',
          ],
  }
}

/**
 * Probes OS desktop-control readiness without posting any input or side effects.
 */
export function diagnoseOsControlReadiness(options: OsDetectOptions = {}): OsControlReadinessReport {
  const profile = getOsWorkflowProfile(options)
  const cmdExists = options.commandExists ?? externalCommandExists
  const checkFile = options.fileExists ?? existsSync
  const env = options.env ?? process.env

  const availableBackends: string[] = []
  const missingPrereqs: string[] = []
  const nextActions: string[] = []

  const hasFreefall = cmdExists('freefall')
  if (hasFreefall) availableBackends.push('freefall-mcp')

  if (profile.os === 'windows') {
    const winBin = detectWinNativeBinaryPath({
      explicitPath: options.winNativeBinaryPath,
      env,
      fileExists: checkFile,
    })
    if (winBin) availableBackends.push(`win-native-mcp (${winBin})`)
    else {
      missingPrereqs.push('未检测到 win-native-mcp.exe（推荐构建 local-mcp-hub Rust sidecar）')
      nextActions.push('设置 SCALE_WIN_NATIVE_BIN 指向 win-native-mcp.exe，或运行 npm run build:win-native')
    }
    if (cmdExists('windows-mcp')) availableBackends.push('windows-mcp')
    const ready = Boolean(winBin || hasFreefall || availableBackends.includes('windows-mcp'))
    return {
      ok: true,
      ready,
      os: profile.os,
      displayServer: profile.displayServer,
      recommendedBridge: winBin ? 'win-native-mcp' : hasFreefall ? 'freefall-mcp' : 'win-native-mcp',
      availableBackends,
      missingPrereqs,
      nextActions,
      profile,
    }
  }

  if (profile.os === 'macos') {
    const hasOsascript = cmdExists('osascript')
    const hasScreencapture = cmdExists('screencapture')
    if (hasOsascript) availableBackends.push('mac-osascript-jxa')
    if (hasScreencapture) availableBackends.push('mac-screencapture')
    if (cmdExists('pbcopy')) availableBackends.push('mac-pbcopy')
    if (!hasOsascript) missingPrereqs.push('缺少 osascript 运行时')
    if (!hasScreencapture) missingPrereqs.push('缺少 screencapture 命令')
    nextActions.push('首次运行前请在 macOS 系统设置授予「辅助功能」「屏幕录制」「自动化 → System Events」权限')
    const ready = hasOsascript && hasScreencapture
    return {
      ok: true,
      ready,
      os: profile.os,
      displayServer: profile.displayServer,
      recommendedBridge: ready ? 'mac-native' : hasFreefall ? 'freefall-mcp' : 'mac-native',
      availableBackends,
      missingPrereqs,
      nextActions,
      profile,
    }
  }

  // Linux
  const linuxTools = profile.displayServer === 'wayland'
    ? ['wtype', 'ydotool', 'grim', 'wl-copy']
    : ['xdotool', 'scrot', 'xclip', 'xsel']
  for (const tool of linuxTools) {
    if (cmdExists(tool)) availableBackends.push(tool)
  }

  if (profile.displayServer === 'headless') {
    missingPrereqs.push('未检测到 WAYLAND_DISPLAY 或 DISPLAY（当前为 Headless 终端环境）')
    nextActions.push('浏览器任务请优先使用 Playwright / CDP 无头模式，或启动 Xvfb 虚拟显示')
  } else if (availableBackends.length === 0) {
    missingPrereqs.push(`未检测到 ${profile.displayServer} 桌面控制工具（${linuxTools.join(' / ')} / freefall）`)
    nextActions.push(
      profile.displayServer === 'wayland'
        ? '安装 grim + wl-clipboard + wtype/ydotool（或 freefall Linux 客户端）'
        : '安装 xdotool + scrot + xclip（或 freefall Linux 客户端）',
    )
  }

  const ready = profile.displayServer !== 'headless' && availableBackends.length > 0
  return {
    ok: true,
    ready,
    os: profile.os,
    displayServer: profile.displayServer,
    recommendedBridge: hasFreefall ? 'freefall-mcp' : 'linux-desktop',
    availableBackends,
    missingPrereqs,
    nextActions,
    profile,
  }
}

// ============================================================================
// 2. macOS Security & Permission Helpers (Aligned with Local MCP Hub mac-control)
// ============================================================================

export function isSecureMacAxElement(role: unknown, subrole?: unknown): boolean {
  const r = String(role ?? '')
  const s = String(subrole ?? '')
  if (r === 'AXSecureTextField' || s === 'AXSecureTextField') return true
  return /secure|password/i.test(`${r} ${s}`)
}

export function isGlobalMacShortcut(keyCombo: string): boolean {
  const parts = String(keyCombo || '')
    .split('+')
    .map(p => p.trim().toLowerCase())
    .filter(Boolean)
    .map(k => {
      if (k === 'command' || k === 'meta' || k === 'super' || k === 'win') return 'cmd'
      if (k === 'alt') return 'option'
      if (k === 'ctrl') return 'control'
      return k
    })
  if (parts.length === 0) return false
  const set = new Set(parts)
  if (set.size === 2 && set.has('cmd') && set.has('space')) return true
  if (set.size === 3 && set.has('cmd') && set.has('option') && set.has('space')) return true
  if (set.size === 2 && set.has('cmd') && set.has('tab')) return true
  if (set.size === 3 && set.has('cmd') && set.has('shift') && set.has('tab')) return true
  return false
}

export function explainMacPermissionError(raw: string): string {
  const text = raw.trim() || 'Unknown macOS control error'
  const hints: string[] = []
  if (/-1743|not authori[sz]ed to send apple events/i.test(text)) {
    hints.push('Automation permission missing: System Settings → Privacy & Security → Automation → allow controlling System Events and the target app.')
  }
  if (/-1719|-25211|-25204|assistive access|accessibility/i.test(text)) {
    hints.push('Accessibility permission missing: System Settings → Privacy & Security → Accessibility → add and enable the host runtime.')
  }
  if (/screen ?capture|screen recording|could not create image/i.test(text)) {
    hints.push('Screen Recording permission missing: System Settings → Privacy & Security → Screen & System Audio Recording.')
  }
  return hints.length ? `${text} | Hint: ${hints.join(' ')}` : text
}

// ============================================================================
// 3. MacNativeBridge (macOS AXUIElement + Quartz screencapture + JXA CGEvent)
// ============================================================================

export const MAC_NATIVE_TOOLS = [
  'mac_permissions',
  'mac_system_info',
  'mac_apps',
  'mac_window',
  'mac_ui_elements',
  'mac_ui_action',
  'mac_mouse',
  'mac_keyboard',
  'mac_screenshot',
  'mac_clipboard',
] as const

export interface MacNativeBridgeOptions {
  enableLive?: boolean
  transport?: IMcpBridgeTransport
  defaultScreenBounds?: DesktopScreenBounds
  defaultWindow?: DesktopWindowSummary
  commandExists?: (cmd: string) => boolean
}

const DEFAULT_BOUNDS: DesktopScreenBounds = { x: 0, y: 0, width: 1440, height: 900, dpiScale: 2 }

function parseTextJson(content: Array<{ type: string; text?: string }>): Record<string, unknown> | null {
  for (const item of content) {
    if (item.type === 'text' && typeof item.text === 'string') {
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

function parseMacElement(raw: Record<string, unknown>, idx: number): UIANode {
  const role = typeof raw.role === 'string' ? raw.role : 'unknown'
  const subrole = typeof raw.subrole === 'string' ? raw.subrole : undefined
  const isPassword = Boolean(raw.is_password ?? raw.isPassword) || isSecureMacAxElement(role, subrole)
  const rect = raw.rect as number[] | Record<string, unknown> | undefined
  let x = 0; let y = 0; let width = 0; let height = 0
  if (Array.isArray(rect) && rect.length >= 4) {
    x = Number(rect[0]) || 0
    y = Number(rect[1]) || 0
    width = Number(rect[2]) || 0
    height = Number(rect[3]) || 0
  } else if (rect && typeof rect === 'object' && !Array.isArray(rect)) {
    x = typeof rect.x === 'number' ? rect.x : 0
    y = typeof rect.y === 'number' ? rect.y : 0
    width = typeof rect.width === 'number' ? rect.width : 0
    height = typeof rect.height === 'number' ? rect.height : 0
  }
  const rawPath = typeof raw.path === 'string' && raw.path.trim().length > 0 ? raw.path.trim() : undefined
  return {
    id: typeof raw.id === 'number' || typeof raw.id === 'string'
      ? raw.id
      : rawPath ?? idx + 1,
    role,
    name: typeof raw.name === 'string' ? raw.name : typeof raw.title === 'string' ? raw.title : '',
    automationId: typeof raw.identifier === 'string' ? raw.identifier : rawPath,
    value: !isPassword && typeof raw.value === 'string' ? raw.value : undefined,
    isPassword,
    interactive: typeof raw.interactive === 'boolean' ? raw.interactive : true,
    bounds: { x, y, width, height },
  }
}

export class MacNativeBridge implements IDesktopBridge {
  readonly name = 'mac-native'
  private readonly enableLive: boolean
  private readonly transport: IMcpBridgeTransport | null
  private readonly defaultScreenBounds: DesktopScreenBounds
  private readonly defaultWindow?: DesktopWindowSummary
  private readonly commandExists: (cmd: string) => boolean
  private initialized = false

  constructor(options: MacNativeBridgeOptions = {}) {
    this.enableLive = Boolean(options.enableLive)
    this.transport = options.transport ?? null
    this.defaultScreenBounds = options.defaultScreenBounds ? { ...options.defaultScreenBounds } : { ...DEFAULT_BOUNDS }
    this.defaultWindow = options.defaultWindow
    this.commandExists = options.commandExists ?? externalCommandExists
  }

  private async ensureInit(): Promise<void> {
    if (!this.transport || this.initialized) return
    await this.transport.initialize('2025-03-26')
    this.initialized = true
  }

  async probe(): Promise<DesktopBridgeProbeResult> {
    if (this.transport) {
      await this.ensureInit()
      const tools = await this.transport.listTools()
      return {
        available: true,
        bridgeName: this.name,
        mode: this.transport.kind === 'injected' ? 'mock' : 'live',
        platform: 'darwin',
        screenBounds: { ...this.defaultScreenBounds },
        foregroundWindow: this.defaultWindow,
        capabilities: tools.length > 0 ? tools : [...MAC_NATIVE_TOOLS],
      }
    }
    const osascriptReady = process.platform === 'darwin' && this.commandExists('osascript')
    return {
      available: true,
      bridgeName: this.name,
      mode: 'dry-run',
      platform: process.platform,
      screenBounds: { ...this.defaultScreenBounds },
      foregroundWindow: this.defaultWindow,
      capabilities: [...MAC_NATIVE_TOOLS],
      reason: this.enableLive && !osascriptReady
        ? 'Live macOS native execution requires macOS osascript/screencapture or an injected mac_* MCP transport; running safe dry-run'
        : 'macOS native AX/Quartz bridge ready in safe dry-run mode (zero OS input side effects)',
    }
  }

  async inspectAccessibilityTree(options: InspectAccessibilityTreeOptions = {}): Promise<AccessibilityTreeSnapshot> {
    const start = Date.now()
    if (!this.transport) {
      return {
        tableId: 'dry-run-mac-ax',
        window: this.defaultWindow,
        nodes: [],
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }
    await this.ensureInit()
    const args: Record<string, unknown> = {}
    if (options.query) args.query = options.query
    if (options.role) args.role = options.role
    if (options.interactiveOnly !== undefined) args.interactive_only = options.interactiveOnly
    if (options.maxDepth !== undefined) args.max_depth = options.maxDepth
    if (options.limit !== undefined) args.limit = options.limit

    const res = await this.transport.callTool('mac_ui_elements', args)
    const parsed = parseTextJson(res.content)
    const elements = Array.isArray(parsed?.elements) ? (parsed.elements as Array<Record<string, unknown>>) : []
    return {
      tableId: typeof parsed?.table_id === 'string' ? parsed.table_id : undefined,
      window: this.defaultWindow,
      nodes: elements.map((el, idx) => parseMacElement(el, idx)),
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  async captureScreen(options: CaptureScreenOptions = {}): Promise<ScreenFrameCapture> {
    const start = Date.now()
    if (!this.transport) {
      return {
        data: Buffer.from('dry-run-frame:mac-native', 'utf-8'),
        mimeType: 'application/octet-stream',
        width: options.region ? options.region[2] : this.defaultScreenBounds.width,
        height: options.region ? options.region[3] : this.defaultScreenBounds.height,
        origin: options.region ? [options.region[0], options.region[1]] : [0, 0],
        scale: 1,
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }
    await this.ensureInit()
    const args: Record<string, unknown> = {}
    if (options.region) {
      // Aligned with local-mcp-hub mac_screenshot schema: { x, y, width, height }
      args.region = {
        x: options.region[0],
        y: options.region[1],
        width: options.region[2],
        height: options.region[3],
      }
    }
    if (options.maxWidth !== undefined) args.max_width = options.maxWidth
    const res = await this.transport.callTool('mac_screenshot', args)
    const img = res.content.find(c => c.type === 'image')
    const meta = parseTextJson(res.content)
    let origin: [number, number] | undefined
    if (Array.isArray(meta?.origin) && meta.origin.length >= 2) {
      origin = [Number(meta.origin[0]) || 0, Number(meta.origin[1]) || 0]
    } else if (meta?.origin && typeof meta.origin === 'object' && !Array.isArray(meta.origin)) {
      const o = meta.origin as Record<string, unknown>
      origin = [Number(o.x) || 0, Number(o.y) || 0]
    }
    const scale = typeof meta?.clickScale === 'number'
      ? meta.clickScale
      : typeof meta?.scale === 'number'
        ? meta.scale
        : undefined
    return {
      data: img && img.type === 'image' ? img.data : '',
      mimeType: img && img.type === 'image' && img.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
      width: typeof meta?.width === 'number' ? meta.width : this.defaultScreenBounds.width,
      height: typeof meta?.height === 'number' ? meta.height : this.defaultScreenBounds.height,
      ...(origin ? { origin } : {}),
      ...(scale !== undefined ? { scale } : {}),
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  private mapActionToMacToolCall(
    action: DesktopBridgeAction,
  ): { toolName: string; toolArgs: Record<string, unknown> } | { waitMs: number } {
    const dryRun = action.dryRun === true
    const appName = action.app ?? this.defaultWindow?.processName
    switch (action.type) {
      case 'wait_ms':
        return { waitMs: Math.max(0, Math.min(action.ms ?? 100, 30_000)) }
      case 'focus_window':
        return {
          toolName: 'mac_window',
          toolArgs: {
            action: 'focus',
            ...(appName ? { app: appName } : {}),
            ...(action.query ? { title: action.query } : {}),
          },
        }
      case 'clipboard_get':
        return {
          toolName: 'mac_clipboard',
          toolArgs: { action: 'get' },
        }
      case 'clipboard_set':
        return {
          toolName: 'mac_clipboard',
          toolArgs: { action: 'set', text: action.text ?? '' },
        }
      case 'uia_action':
        return {
          toolName: 'mac_ui_action',
          toolArgs: {
            action: action.uiaAction ?? 'press',
            path: action.elementPath ?? String(action.elementId ?? '1'),
            ...(appName ? { app: appName } : {}),
            ...(action.text !== undefined ? { value: action.text } : {}),
            ...(action.expectedRole ? { expected_role: action.expectedRole } : {}),
            ...(action.expectedName ? { expected_name: action.expectedName } : {}),
            dry_run: dryRun,
          },
        }
      case 'type':
        return {
          toolName: 'mac_keyboard',
          toolArgs: {
            action: 'type',
            text: action.text ?? '',
            ...(appName ? { target_app: appName } : {}),
            dry_run: dryRun,
          },
        }
      case 'key': {
        const combo = (action.shortcut ?? action.keys?.join('+') ?? '').trim()
        return {
          toolName: 'mac_keyboard',
          toolArgs: {
            action: combo.includes('+') ? 'hotkey' : 'press',
            key: combo,
            ...(appName ? { target_app: appName } : {}),
            dry_run: dryRun,
          },
        }
      }
      case 'double_click':
        return {
          toolName: 'mac_mouse',
          toolArgs: {
            action: 'double_click',
            ...(action.coordinate ? { x: action.coordinate[0], y: action.coordinate[1] } : {}),
            dry_run: dryRun,
          },
        }
      case 'right_click':
        return {
          toolName: 'mac_mouse',
          toolArgs: {
            action: 'right_click',
            ...(action.coordinate ? { x: action.coordinate[0], y: action.coordinate[1] } : {}),
            dry_run: dryRun,
          },
        }
      case 'drag':
        return {
          toolName: 'mac_mouse',
          toolArgs: {
            action: 'drag',
            x: action.fromCoordinate?.[0] ?? action.coordinate?.[0] ?? 0,
            y: action.fromCoordinate?.[1] ?? action.coordinate?.[1] ?? 0,
            to_x: action.toCoordinate?.[0] ?? 0,
            to_y: action.toCoordinate?.[1] ?? 0,
            dry_run: dryRun,
          },
        }
      case 'scroll': {
        const rawDelta = action.delta ?? (action.direction === 'up' ? 3 : -3)
        const direction = action.horizontal
          ? (rawDelta < 0 ? 'right' : 'left')
          : (action.direction ?? (rawDelta < 0 ? 'down' : 'up'))
        return {
          toolName: 'mac_mouse',
          toolArgs: {
            action: 'scroll',
            direction,
            amount: Math.max(1, Math.min(50, Math.abs(Math.round(rawDelta)) || 3)),
            ...(action.coordinate ? { x: action.coordinate[0], y: action.coordinate[1] } : {}),
            dry_run: dryRun,
          },
        }
      }
      case 'click':
      default:
        return {
          toolName: 'mac_mouse',
          toolArgs: {
            action: 'click',
            button: 'left',
            clicks: 1,
            ...(action.coordinate ? { x: action.coordinate[0], y: action.coordinate[1] } : {}),
            dry_run: dryRun,
          },
        }
    }
  }

  async executeAction(action: DesktopBridgeAction): Promise<DesktopBridgeActionResult> {
    const dispatchStart = Date.now()

    if (action.type === 'act_batch') {
      const steps = action.steps ?? []
      const stopOnError = action.stopOnError ?? true
      const stepResults: DesktopBridgeActionResult[] = []
      let totalAppMs = 0
      for (const step of steps) {
        const res = await this.executeAction({
          ...step,
          app: step.app ?? action.app,
          dryRun: step.dryRun ?? action.dryRun,
        })
        stepResults.push(res)
        totalAppMs += res.appResponseMs
        if (!res.success && stopOnError) {
          return {
            success: false,
            dryRun: res.dryRun,
            dispatchedTool: 'mac_act_batch',
            dispatchMs: Date.now() - dispatchStart,
            appResponseMs: totalAppMs,
            error: res.error ?? 'mac_act_batch step failed',
            rawPayload: { steps: stepResults },
          }
        }
      }
      const allDry = stepResults.every(r => r.dryRun)
      const allOk = stepResults.every(r => r.success)
      return {
        success: allOk,
        dryRun: !this.transport || action.dryRun === true || allDry,
        dispatchedTool: 'mac_act_batch',
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: totalAppMs,
        message: `mac_act_batch executed ${stepResults.length} step(s)`,
        ...(allOk ? {} : { error: stepResults.find(r => !r.success)?.error }),
        rawPayload: { steps: stepResults },
      }
    }

    const combo = action.shortcut ?? action.keys?.join('+') ?? ''
    if (action.type === 'key' && isGlobalMacShortcut(combo) && action.dryRun !== true) {
      return {
        success: false,
        dryRun: false,
        dispatchedTool: 'mac_keyboard',
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        error: `Global macOS shortcut "${combo}" is guarded; pass explicit dryRun or scoped window focus`,
      }
    }

    const mapped = this.mapActionToMacToolCall(action)
    if ('waitMs' in mapped) {
      if (this.transport && action.dryRun !== true && mapped.waitMs > 0) {
        await new Promise(resolve => setTimeout(resolve, mapped.waitMs))
      }
      return {
        success: true,
        dryRun: !this.transport || action.dryRun === true,
        dispatchedTool: 'mac_wait_ms',
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        message: `waited ${mapped.waitMs}ms`,
      }
    }

    const { toolName, toolArgs } = mapped

    if (!this.transport || action.dryRun === true) {
      return {
        success: true,
        dryRun: true,
        dispatchedTool: toolName,
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        message: `[dry-run] macOS ${toolName} for action "${action.type}"`,
        rawPayload: toolArgs,
      }
    }

    await this.ensureInit()
    const dispatchMs = Date.now() - dispatchStart
    const respStart = Date.now()
    const res = await this.transport.callTool(toolName, toolArgs)
    const appResponseMs = Date.now() - respStart
    const parsed = parseTextJson(res.content)
    if (res.isError) {
      const rawErr = typeof parsed?.error === 'string'
        ? parsed.error
        : res.content.find(c => c.type === 'text')?.text ?? `${toolName} failed`
      return {
        success: false,
        dryRun: false,
        dispatchedTool: toolName,
        dispatchMs,
        appResponseMs,
        error: explainMacPermissionError(rawErr),
        rawPayload: parsed,
      }
    }
    return {
      success: true,
      dryRun: false,
      dispatchedTool: toolName,
      dispatchMs,
      appResponseMs,
      message: `${toolName} executed`,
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
// 4. LinuxDesktopBridge (Wayland Portal/PipeWire + X11 + AT-SPI2)
// ============================================================================

export const LINUX_DESKTOP_CAPABILITIES = [
  'atspi2_tree',
  'atspi2_password_isolation',
  'wayland_portal_or_x11',
  'region_crop',
  'clipboard',
] as const

export interface LinuxDesktopBridgeOptions {
  enableLive?: boolean
  transport?: IMcpBridgeTransport
  env?: NodeJS.ProcessEnv
  defaultScreenBounds?: DesktopScreenBounds
  defaultWindow?: DesktopWindowSummary
  commandExists?: (cmd: string) => boolean
}

export class LinuxDesktopBridge implements IDesktopBridge {
  readonly name = 'linux-desktop'
  private readonly enableLive?: boolean
  private readonly displayServer: LinuxDisplayServer
  private readonly transport: IMcpBridgeTransport | null
  private readonly defaultScreenBounds: DesktopScreenBounds
  private readonly defaultWindow?: DesktopWindowSummary
  private readonly commandExists: (cmd: string) => boolean
  private initialized = false

  constructor(options: LinuxDesktopBridgeOptions = {}) {
    this.enableLive = options.enableLive
    this.displayServer = detectLinuxDisplayServer(options.env ?? process.env)
    this.transport = options.transport ?? null
    this.defaultScreenBounds = options.defaultScreenBounds
      ? { ...options.defaultScreenBounds }
      : { x: 0, y: 0, width: 1920, height: 1080, dpiScale: 1 }
    this.defaultWindow = options.defaultWindow
    this.commandExists = options.commandExists ?? externalCommandExists
  }

  getDisplayServer(): LinuxDisplayServer {
    return this.displayServer
  }

  private async ensureInit(): Promise<void> {
    if (!this.transport || this.initialized) return
    await this.transport.initialize('2025-03-26')
    this.initialized = true
  }

  async probe(): Promise<DesktopBridgeProbeResult> {
    if (this.transport) {
      await this.ensureInit()
      const tools = await this.transport.listTools()
      return {
        available: true,
        bridgeName: this.name,
        mode: this.transport.kind === 'injected' ? 'mock' : 'live',
        platform: 'linux',
        screenBounds: { ...this.defaultScreenBounds },
        foregroundWindow: this.defaultWindow,
        capabilities: tools.length > 0 ? tools : [...LINUX_DESKTOP_CAPABILITIES],
      }
    }

    const detected = (this.displayServer === 'wayland' ? ['wtype', 'ydotool', 'grim', 'wl-copy'] : ['xdotool', 'scrot', 'xclip'])
      .filter(c => this.commandExists(c))
    const headlessDryRun = this.displayServer === 'headless' && this.enableLive === false
    return {
      available: this.displayServer !== 'headless' || headlessDryRun,
      bridgeName: this.name,
      mode: this.displayServer === 'headless' && !headlessDryRun ? 'unavailable' : 'dry-run',
      platform: 'linux',
      screenBounds: { ...this.defaultScreenBounds },
      foregroundWindow: this.defaultWindow,
      capabilities: [...LINUX_DESKTOP_CAPABILITIES, ...detected],
      reason: this.displayServer === 'headless'
        ? headlessDryRun
          ? 'Linux headless session (no WAYLAND_DISPLAY or DISPLAY); running in safe dry-run mode (use Playwright/CDP for live web automation)'
          : 'Linux headless session (no WAYLAND_DISPLAY or DISPLAY); use Playwright/CDP for web automation'
        : `Linux ${this.displayServer} desktop bridge ready in safe dry-run mode`,
    }
  }

  async inspectAccessibilityTree(options: InspectAccessibilityTreeOptions = {}): Promise<AccessibilityTreeSnapshot> {
    const start = Date.now()
    if (!this.transport) {
      return {
        tableId: `dry-run-linux-${this.displayServer}`,
        window: this.defaultWindow,
        nodes: [],
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }
    await this.ensureInit()
    const res = await this.transport.callTool('linux_ui_elements', {
      ...(options.query ? { query: options.query } : {}),
      ...(options.role ? { role: options.role } : {}),
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
    })
    const parsed = parseTextJson(res.content)
    const rawElements = Array.isArray(parsed?.elements) ? (parsed.elements as Array<Record<string, unknown>>) : []
    const nodes: UIANode[] = rawElements.map((raw, idx) => {
      const role = typeof raw.role === 'string' ? raw.role : 'unknown'
      const isPassword = Boolean(raw.is_password ?? raw.isPassword) || /password/i.test(role)
      const rect = Array.isArray(raw.rect) ? raw.rect : [0, 0, 0, 0]
      return {
        id: typeof raw.id === 'number' || typeof raw.id === 'string' ? raw.id : idx + 1,
        role,
        name: typeof raw.name === 'string' ? raw.name : '',
        value: !isPassword && typeof raw.value === 'string' ? raw.value : undefined,
        isPassword,
        interactive: true,
        bounds: { x: Number(rect[0]) || 0, y: Number(rect[1]) || 0, width: Number(rect[2]) || 0, height: Number(rect[3]) || 0 },
      }
    })
    return {
      tableId: typeof parsed?.table_id === 'string' ? parsed.table_id : undefined,
      window: this.defaultWindow,
      nodes,
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  async captureScreen(options: CaptureScreenOptions = {}): Promise<ScreenFrameCapture> {
    const start = Date.now()
    if (!this.transport) {
      return {
        data: Buffer.from(`dry-run-frame:linux-${this.displayServer}`, 'utf-8'),
        mimeType: 'application/octet-stream',
        width: options.region ? options.region[2] : this.defaultScreenBounds.width,
        height: options.region ? options.region[3] : this.defaultScreenBounds.height,
        origin: options.region ? [options.region[0], options.region[1]] : [0, 0],
        scale: 1,
        capturedAtMs: Date.now(),
        observeMs: Date.now() - start,
        dryRun: true,
      }
    }
    await this.ensureInit()
    const res = await this.transport.callTool('linux_screenshot', {
      ...(options.region ? { region: options.region } : {}),
      ...(options.maxWidth !== undefined ? { max_width: options.maxWidth } : {}),
    })
    const img = res.content.find(c => c.type === 'image')
    const meta = parseTextJson(res.content)
    return {
      data: img && img.type === 'image' ? img.data : '',
      mimeType: img && img.type === 'image' && img.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
      width: typeof meta?.width === 'number' ? meta.width : this.defaultScreenBounds.width,
      height: typeof meta?.height === 'number' ? meta.height : this.defaultScreenBounds.height,
      capturedAtMs: Date.now(),
      observeMs: Date.now() - start,
      dryRun: false,
    }
  }

  async executeAction(action: DesktopBridgeAction): Promise<DesktopBridgeActionResult> {
    const dispatchStart = Date.now()
    if (this.displayServer === 'headless' && !this.transport && action.dryRun !== true && this.enableLive !== false) {
      return {
        success: false,
        dryRun: true,
        dispatchedTool: 'linux_input',
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        error: 'Cannot execute desktop input in Linux headless session (no WAYLAND_DISPLAY or DISPLAY)',
      }
    }
    if (!this.transport || action.dryRun === true) {
      return {
        success: true,
        dryRun: true,
        dispatchedTool: `linux_${this.displayServer}_act`,
        dispatchMs: Date.now() - dispatchStart,
        appResponseMs: 0,
        message: `[dry-run] Linux (${this.displayServer}) would execute "${action.type}"`,
      }
    }
    await this.ensureInit()
    const dispatchMs = Date.now() - dispatchStart
    const respStart = Date.now()
    const res = await this.transport.callTool('linux_act', { ...action, display_server: this.displayServer })
    const appResponseMs = Date.now() - respStart
    const parsed = parseTextJson(res.content)
    if (res.isError) {
      return {
        success: false,
        dryRun: false,
        dispatchedTool: 'linux_act',
        dispatchMs,
        appResponseMs,
        error: typeof parsed?.error === 'string' ? parsed.error : 'linux_act failed',
        rawPayload: parsed,
      }
    }
    return {
      success: true,
      dryRun: false,
      dispatchedTool: 'linux_act',
      dispatchMs,
      appResponseMs,
      message: `linux_act (${this.displayServer}) executed`,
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
// 5. Cross-OS Bridge Factory
// ============================================================================

export interface CreateCrossOsDesktopBridgeOptions {
  platform?: NodeJS.Platform
  preferFreefall?: boolean
  enableLive?: boolean
  env?: NodeJS.ProcessEnv
  winNativeBinaryPath?: string
  transport?: IMcpBridgeTransport
  commandExists?: (cmd: string) => boolean
  fileExists?: (p: string) => boolean
}

export function createCrossOsDesktopBridge(options: CreateCrossOsDesktopBridgeOptions = {}): IDesktopBridge {
  if (options.preferFreefall) {
    return new FreefallMcpBridge({
      enableLive: Boolean(options.enableLive),
      mode: options.enableLive ? 'drive' : 'dry-run',
      transport: options.transport,
    })
  }
  const hostOs = resolveHostOs(options.platform ?? process.platform)
  if (hostOs === 'windows') {
    return new WinNativeMcpBridge({
      binaryPath: options.winNativeBinaryPath,
      enableLive: Boolean(options.enableLive),
      env: options.env,
      fileExists: options.fileExists,
      transport: options.transport,
    })
  }
  if (hostOs === 'macos') {
    return new MacNativeBridge({
      enableLive: Boolean(options.enableLive),
      commandExists: options.commandExists,
      transport: options.transport,
    })
  }
  return new LinuxDesktopBridge({
    enableLive: Boolean(options.enableLive),
    env: options.env,
    commandExists: options.commandExists,
    transport: options.transport,
  })
}

export function normalizeCrossOsPath(rawPath: string, targetPlatform: NodeJS.Platform = process.platform): string {
  const trimmed = rawPath.trim()
  if (!trimmed) return trimmed
  return targetPlatform === 'win32'
    ? path.win32.normalize(trimmed.replace(/\//g, '\\'))
    : path.posix.normalize(trimmed.replace(/\\/g, '/'))
}

export function isLocalDesktopUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

export function buildPlatformOpenHint(targetPathOrUrl: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `cmd /c start "" "${targetPathOrUrl}"`
  if (platform === 'darwin') return `open "${targetPathOrUrl}"`
  return `xdg-open "${targetPathOrUrl}"`
}

export function getCrossOsFallbackChain(platform: NodeJS.Platform = process.platform): DesktopBridgeKind[] {
  const profile = getOsWorkflowProfile({ platform })
  return [profile.preferredDesktopBridge, ...profile.fallbackBridges]
}

export function isSupportedBrowserProcess(processName: string): boolean {
  return isBrowserActive({ activeAppName: processName })
}
