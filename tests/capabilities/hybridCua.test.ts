import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '../../src/core/eventBus.js'
import {
  ComputerSafetyGuard,
  EmergencyStopLatch,
  FrameChangeGate,
  computeIoU,
  dedupePerceptionElements,
  getCuaClockTelemetryPath,
  readCuaClockTraces,
  recordCuaClockTrace,
  summarizeCuaClockTraces,
  tryInstantShortcut,
  type UIANode,
  type VisionBox,
} from '../../src/capabilities/ComputerControlProtocol.js'
import {
  FREEFALL_MCP_DESCRIPTOR,
  FreefallMcpBridge,
  WIN_NATIVE_BIN_ENV,
  WIN_NATIVE_MCP_TOOLS,
  WinNativeMcpBridge,
  detectWinNativeBinaryPath,
  type DesktopBridgeAction,
  type DesktopBridgeActionResult,
  type DesktopBridgeProbeResult,
  type IDesktopBridge,
  type IMcpBridgeTransport,
  type McpToolCallResult,
} from '../../src/capabilities/WinNativeBridge.js'
import {
  CUACapability,
  PlaywrightComputerCapability,
} from '../../src/capabilities/ComputerCapability.js'
import { CapabilityRegistry } from '../../src/capabilities/CapabilityRegistry.js'
import { safeRmSync } from '../helpers/fs.js'

function createMockMcpTransport(
  overrides: Partial<Record<string, (args: Record<string, unknown>) => McpToolCallResult>> = {}
): {
  transport: IMcpBridgeTransport
  calls: Array<{ name: string; args: Record<string, unknown> }>
} {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const transport: IMcpBridgeTransport = {
    kind: 'injected',
    async initialize(protocolVersion = '2025-03-26') {
      return {
        protocolVersion,
        serverInfo: { name: 'win-native-mcp', version: '0.1.0-test' },
      }
    },
    async listTools() {
      return [...WIN_NATIVE_MCP_TOOLS]
    },
    async callTool(name, args) {
      calls.push({ name, args })
      if (overrides[name]) {
        return overrides[name]!(args)
      }
      if (name === 'system_info') {
        return {
          isError: false,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                virtual_screen: { x: 0, y: 0, width: 2560, height: 1440, dpi_scale: 1.25 },
                foreground_window: {
                  hwnd: 4242,
                  pid: 9001,
                  start_time: 1710000000000,
                  title: 'SCALE Docs - Google Chrome',
                  process_name: 'chrome.exe',
                },
              }),
            },
          ],
        }
      }
      if (name === 'ui_elements') {
        return {
          isError: false,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                table_id: 'tbl-101',
                window: {
                  hwnd: 4242,
                  pid: 9001,
                  start_time: 1710000000000,
                  title: 'SCALE Docs - Google Chrome',
                  process_name: 'chrome.exe',
                  foreground: true,
                },
                elements: [
                  {
                    element_id: 1,
                    role: 'Button',
                    name: 'Search',
                    automation_id: 'btn-search',
                    rect: { x: 100, y: 200, width: 120, height: 40 },
                    interactive: true,
                  },
                  {
                    element_id: 2,
                    role: 'Edit',
                    name: 'Password',
                    is_password: true,
                    value: 'SUPER-SECRET-SHOULD-NOT-LEAK',
                    rect: { x: 100, y: 260, width: 240, height: 36 },
                    interactive: true,
                  },
                ],
              }),
            },
          ],
        }
      }
      if (name === 'screenshot') {
        return {
          isError: false,
          content: [
            { type: 'image', data: 'fake-jpeg-frame-v1', mimeType: 'image/jpeg' },
            { type: 'text', text: JSON.stringify({ width: 1600, height: 900 }) },
          ],
        }
      }
      return {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ ok: true, tool: name, args }) }],
      }
    },
    async close() {
      // no-op
    },
  }
  return { transport, calls }
}

function createFakeDesktopBridge(options: {
  uiaNodes?: UIANode[]
  frames?: string[]
  isBrowser?: boolean
  appName?: string
  executeError?: string
} = {}): {
  bridge: IDesktopBridge
  executedActions: DesktopBridgeAction[]
  closed: () => boolean
} {
  const executedActions: DesktopBridgeAction[] = []
  let frameIndex = 0
  let isClosed = false
  const frames = options.frames ?? ['frame-A']
  const appName = options.appName ?? 'chrome.exe'
  const isBrowser = options.isBrowser ?? true

  const bridge: IDesktopBridge = {
    name: 'mock-desktop-bridge',
    async probe(): Promise<DesktopBridgeProbeResult> {
      return {
        available: true,
        bridgeName: 'mock-desktop-bridge',
        mode: 'mock',
        platform: 'win32',
        screenBounds: { x: 0, y: 0, width: 1920, height: 1080, dpiScale: 1 },
        foregroundWindow: {
          hwnd: 1001,
          pid: 5555,
          startTime: 1700000000000,
          title: 'Mock Active Window',
          processName: appName,
          isBrowser,
          foreground: true,
        },
        capabilities: ['ui_elements', 'ui_action', 'background_input', 'screenshot'],
      }
    },
    async inspectAccessibilityTree() {
      return {
        tableId: 'mock-table-1',
        window: {
          hwnd: 1001,
          pid: 5555,
          startTime: 1700000000000,
          title: 'Mock Active Window',
          processName: appName,
          isBrowser,
          foreground: true,
        },
        nodes: options.uiaNodes ?? [],
        capturedAtMs: Date.now(),
        observeMs: 2,
        dryRun: false,
      }
    },
    async captureScreen() {
      const data = frames[Math.min(frameIndex, frames.length - 1)]
      frameIndex += 1
      return {
        data,
        mimeType: 'image/jpeg',
        width: 1920,
        height: 1080,
        capturedAtMs: Date.now(),
        observeMs: 3,
        dryRun: false,
      }
    },
    async executeAction(action: DesktopBridgeAction): Promise<DesktopBridgeActionResult> {
      executedActions.push(action)
      if (options.executeError) {
        return {
          success: false,
          dryRun: false,
          dispatchedTool: 'background_input',
          dispatchMs: 1,
          appResponseMs: 1,
          error: options.executeError,
        }
      }
      return {
        success: true,
        dryRun: false,
        dispatchedTool: action.type === 'uia_action' ? 'ui_action' : 'background_input',
        dispatchMs: 1,
        appResponseMs: 2,
        message: `executed ${action.type}`,
      }
    },
    async close() {
      isClosed = true
    },
  }

  return { bridge, executedActions, closed: () => isClosed }
}

describe('P2 Hybrid Computer Control CUA', () => {
  let tempRoot: string
  let eventBus: EventBus

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'scale-p2-cua-'))
    eventBus = new EventBus({ eventsDir: join(tempRoot, 'events') })
  })

  afterEach(() => {
    safeRmSync(tempRoot)
  })

  // ==========================================================================
  // Pillar 1: Freefall-Style 1ms Instant Shortcuts + Browser-Only Guard
  // ==========================================================================
  describe('tryInstantShortcut', () => {
    it('matches app-agnostic scroll up/down and undo with plannerCalls: 0', () => {
      const down = tryInstantShortcut('scroll down 5', { activeAppName: 'notepad.exe', isBrowser: false })
      expect(down).not.toBeNull()
      expect(down!.plannerCalls).toBe(0)
      expect(down!.intent).toBe('scroll_down')
      expect(down!.action).toEqual({ type: 'scroll', direction: 'down', delta: -5 })

      const upSlight = tryInstantShortcut('scroll up a bit', { activeAppName: 'notepad.exe', isBrowser: false })
      expect(upSlight).not.toBeNull()
      expect(upSlight!.plannerCalls).toBe(0)
      expect(upSlight!.action).toEqual({ type: 'scroll', direction: 'up', delta: 1 })

      const undoWin = tryInstantShortcut('undo', { activeAppName: 'notepad.exe', isBrowser: false, platform: 'win32' })
      expect(undoWin).not.toBeNull()
      expect(undoWin!.plannerCalls).toBe(0)
      expect(undoWin!.action).toEqual({ type: 'key', keys: ['ctrl', 'z'], shortcut: 'ctrl+z' })

      const undoMac = tryInstantShortcut('undo', { activeAppName: 'TextEdit', isBrowser: false, platform: 'darwin' })
      expect(undoMac!.action).toEqual({ type: 'key', keys: ['cmd', 'z'], shortcut: 'cmd+z' })
    })

    it('matches browser-only commands (find/back/forward/reload/new tab) when active app is a browser', () => {
      const browserCtx = { activeAppName: 'chrome.exe', isBrowser: true, platform: 'win32' as const }

      const find = tryInstantShortcut('find', browserCtx)
      const back = tryInstantShortcut('back', browserCtx)
      const forward = tryInstantShortcut('forward', browserCtx)
      const reload = tryInstantShortcut('reload', browserCtx)
      const newTab = tryInstantShortcut('new tab', browserCtx)

      expect(find?.action).toEqual({ type: 'key', keys: ['ctrl', 'f'], shortcut: 'ctrl+f' })
      expect(back?.action).toEqual({ type: 'key', keys: ['alt', 'left'], shortcut: 'alt+left' })
      expect(forward?.action).toEqual({ type: 'key', keys: ['alt', 'right'], shortcut: 'alt+right' })
      expect(reload?.action).toEqual({ type: 'key', keys: ['ctrl', 'r'], shortcut: 'ctrl+r' })
      expect(newTab?.action).toEqual({ type: 'key', keys: ['ctrl', 't'], shortcut: 'ctrl+t' })

      for (const match of [find, back, forward, reload, newTab]) {
        expect(match?.plannerCalls).toBe(0)
        expect(match?.requiresBrowser).toBe(true)
      }

      // Auto-detects browser from activeAppName when isBrowser is omitted
      const edgeReload = tryInstantShortcut('refresh page', { activeAppName: 'msedge.exe', platform: 'win32' })
      expect(edgeReload?.intent).toBe('reload')
      expect(edgeReload?.plannerCalls).toBe(0)
    })

    it('enforces browser-only guard: returns null for find/back/forward/reload/new-tab outside a browser', () => {
      const nonBrowserCtx = { activeAppName: 'notepad.exe', isBrowser: false }
      expect(tryInstantShortcut('find', nonBrowserCtx)).toBeNull()
      expect(tryInstantShortcut('back', nonBrowserCtx)).toBeNull()
      expect(tryInstantShortcut('forward', nonBrowserCtx)).toBeNull()
      expect(tryInstantShortcut('reload', nonBrowserCtx)).toBeNull()
      expect(tryInstantShortcut('new tab', nonBrowserCtx)).toBeNull()

      // Even if activeAppName looks like a browser, explicit isBrowser: false must win
      expect(tryInstantShortcut('reload', { activeAppName: 'chrome.exe', isBrowser: false })).toBeNull()

      // Complex multi-step intents must not falsely shortcut
      expect(tryInstantShortcut('open settings and enable dark mode', { isBrowser: true })).toBeNull()
    })
  })

  // ==========================================================================
  // Pillar 2: FrameChangeGate (SHA-256 Change-Gated Frame Stream)
  // ==========================================================================
  describe('FrameChangeGate', () => {
    it('skips identical frames with SHA-256 hash comparison and passes changed frames', () => {
      const gate = new FrameChangeGate()

      const d1 = gate.evaluate(Buffer.from('frame-bytes-001'))
      expect(d1.changed).toBe(true)
      expect(d1.skippedFrames).toBe(0)
      expect(d1.frameHash).toMatch(/^[a-f0-9]{64}$/)
      expect(d1.visionTokensSaved).toBe(false)

      const d2 = gate.evaluate(Buffer.from('frame-bytes-001'))
      expect(d2.changed).toBe(false)
      expect(d2.skippedFrames).toBe(1)
      expect(d2.frameHash).toBe(d1.frameHash)
      expect(d2.visionTokensSaved).toBe(true)

      const d3 = gate.evaluate(Buffer.from('frame-bytes-001'))
      expect(d3.changed).toBe(false)
      expect(d3.skippedFrames).toBe(2)

      const d4 = gate.evaluate(Buffer.from('frame-bytes-002'))
      expect(d4.changed).toBe(true)
      expect(d4.skippedFrames).toBe(2)
      expect(d4.frameHash).not.toBe(d1.frameHash)

      expect(gate.getStats()).toEqual({
        totalFrames: 4,
        passedFrames: 2,
        skippedFrames: 2,
        lastHash: d4.frameHash,
      })

      gate.reset()
      expect(gate.getStats().totalFrames).toBe(0)
    })

    it('normalizes data-URI prefixes so equivalent base64 frames hash identically', () => {
      const gate = new FrameChangeGate()
      const a = gate.evaluate('data:image/jpeg;base64,QUJDREVG')
      const b = gate.evaluate('QUJDREVG')
      expect(a.changed).toBe(true)
      expect(b.changed).toBe(false)
      expect(b.frameHash).toBe(a.frameHash)
    })
  })

  // ==========================================================================
  // Pillar 3: OSWorld Dual-Stream UIA + Vision Deduplication
  // ==========================================================================
  describe('dedupePerceptionElements', () => {
    it('keeps all UIA nodes first and drops overlapping Vision boxes with IoU >= threshold', () => {
      const uiaNodes: UIANode[] = [
        {
          id: 1,
          role: 'Button',
          name: 'Submit',
          automationId: 'btn-submit',
          bounds: { x: 100, y: 100, width: 100, height: 40 },
        },
        {
          id: 2,
          role: 'Edit',
          name: 'Email',
          bounds: { x: 100, y: 40, width: 200, height: 36 },
        },
      ]

      const visionBoxes: VisionBox[] = [
        // Exact overlap with UIA Button (IoU = 1.0 -> dropped)
        { id: 'v1', label: 'Submit Button', bounds: { x: 100, y: 100, width: 100, height: 40 } },
        // High overlap with UIA Button (IoU > 0.5 -> dropped)
        { id: 'v2', label: 'Submit Shift', bounds: { x: 105, y: 102, width: 98, height: 38 } },
        // Slight overlap (IoU < 0.5 -> kept)
        { id: 'v3', label: 'Side Icon', bounds: { x: 185, y: 100, width: 100, height: 40 } },
        // Completely disjoint canvas widget -> kept
        { id: 'v4', label: 'Canvas Chart Node', confidence: 0.92, bounds: { x: 500, y: 300, width: 80, height: 80 } },
      ]

      expect(computeIoU(uiaNodes[0].bounds, visionBoxes[0].bounds)).toBe(1)
      expect(computeIoU(uiaNodes[0].bounds, visionBoxes[2].bounds)).toBeLessThan(0.5)

      const result = dedupePerceptionElements(uiaNodes, visionBoxes, 0.5)

      expect(result.uiaCount).toBe(2)
      expect(result.visionInputCount).toBe(4)
      expect(result.visionDroppedCount).toBe(2)
      expect(result.visionKeptCount).toBe(2)
      expect(result.elements).toHaveLength(4)

      // UIA nodes always come first
      expect(result.elements[0].source).toBe('uia')
      expect(result.elements[0].id).toBe('uia:1')
      expect(result.elements[0].center).toEqual([150, 120])
      expect(result.elements[1].source).toBe('uia')
      expect(result.elements[2].source).toBe('vision')
      expect(result.elements[2].id).toBe('vision:v3')
      expect(result.elements[3].source).toBe('vision')
      expect(result.elements[3].id).toBe('vision:v4')
      expect(result.elements[3].confidence).toBe(0.92)
    })
  })

  // ==========================================================================
  // Pillar 4: ComputerSafetyGuard + EmergencyStopLatch
  // ==========================================================================
  describe('ComputerSafetyGuard & EmergencyStopLatch', () => {
    it('triggers emergency stop on double-Esc within 1000ms and resets cleanly', () => {
      const latch = new EmergencyStopLatch({ doubleEscWindowMs: 1000 })

      const first = latch.recordEscapeKey(1000)
      expect(first.triggered).toBe(false)
      expect(latch.isHalted()).toBe(false)

      // Outside 1000ms window -> does not halt
      const tooLate = latch.recordEscapeKey(2500)
      expect(tooLate.triggered).toBe(false)
      expect(latch.isHalted()).toBe(false)

      // Second Esc within 1000ms of 2500 -> triggers full halt
      const second = latch.recordEscapeKey(3100)
      expect(second.triggered).toBe(true)
      expect(second.halted).toBe(true)
      expect(second.elapsedMs).toBe(600)
      expect(latch.isHalted()).toBe(true)

      latch.reset()
      expect(latch.isHalted()).toBe(false)
      expect(latch.isPaused()).toBe(false)
    })

    it('pauses on human user interrupt and validates coordinates', () => {
      const guard = new ComputerSafetyGuard({
        safetyMode: 'strict',
        screenBounds: { minX: 0, minY: 0, maxX: 1920, maxY: 1080 },
      })

      expect(guard.evaluate({ type: 'click', coordinate: [500, 400] }).allowed).toBe(true)

      const outOfBounds = guard.evaluate({ type: 'click', coordinate: [2500, 400] })
      expect(outOfBounds.allowed).toBe(false)
      expect(outOfBounds.blockedByInvalidCoordinate).toBe(true)

      const negativeCoord = guard.evaluate({ type: 'click', coordinate: [-5, 100] })
      expect(negativeCoord.allowed).toBe(false)
      expect(negativeCoord.blockedByInvalidCoordinate).toBe(true)

      guard.triggerUserInterrupt('Mouse moved by user')
      const pausedVerdict = guard.evaluate({ type: 'click', coordinate: [500, 400] })
      expect(pausedVerdict.allowed).toBe(false)
      expect(pausedVerdict.blockedByUserInterrupt).toBe(true)

      guard.reset()
      expect(guard.evaluate({ type: 'click', coordinate: [500, 400] }).allowed).toBe(true)
    })

    it('blocks all high-risk actions until explicit confirmed: true is supplied', () => {
      const guard = new ComputerSafetyGuard({ safetyMode: 'strict' })

      const highRiskCases = [
        { req: { type: 'intent' as const, intentText: 'send email to finance team' }, expected: 'send_message_or_email' },
        { req: { type: 'intent' as const, intentText: 'delete file report.xlsx' }, expected: 'delete_or_destroy' },
        { req: { type: 'intent' as const, intentText: 'click pay now to complete payment' }, expected: 'payment_or_purchase' },
        { req: { type: 'type' as const, text: 'abc', isPasswordField: true }, expected: 'password_or_credential' },
        { req: { type: 'key' as const, keys: ['Alt', 'F4'] }, expected: 'destructive_shortcut' },
        { req: { type: 'key' as const, shortcut: 'Shift+Delete' }, expected: 'destructive_shortcut' },
      ]

      for (const { req, expected } of highRiskCases) {
        const blocked = guard.evaluate(req)
        expect(blocked.allowed).toBe(false)
        expect(blocked.requiresConfirmation).toBe(true)
        expect(blocked.riskCategory).toBe(expected)

        const confirmed = guard.evaluate({ ...req, confirmed: true })
        expect(confirmed.allowed).toBe(true)
        expect(confirmed.requiresConfirmation).toBe(false)
      }
    })
  })

  // ==========================================================================
  // Pillar 5: 6-Clock Telemetry JSONL Persistence
  // ==========================================================================
  describe('recordCuaClockTrace & summary', () => {
    it('appends valid 6-clock JSONL entries to <scaleDir>/telemetry/cua-clocks.jsonl', () => {
      const scaleDir = join(tempRoot, '.scale')

      const r1 = recordCuaClockTrace(scaleDir, {
        actionType: 'scroll',
        intent: 'scroll down',
        observeMs: 0,
        transportMs: 0.2,
        inferMs: 0,
        dispatchMs: 0.4,
        appResponseMs: 0.5,
        feedbackMs: 0.1,
        totalMs: 1.2,
        shortcutBypassed: true,
        success: true,
      })
      const r2 = recordCuaClockTrace(scaleDir, {
        actionType: 'click',
        intent: 'click search button',
        observeMs: 14,
        transportMs: 3,
        inferMs: 120,
        dispatchMs: 2,
        appResponseMs: 18,
        feedbackMs: 4,
        totalMs: 161,
        shortcutBypassed: false,
        frameSkipped: true,
        success: true,
      })

      const expectedPath = getCuaClockTelemetryPath(scaleDir)
      expect(r1.path).toBe(expectedPath)
      expect(r2.path).toBe(expectedPath)
      expect(existsSync(expectedPath)).toBe(true)

      const rawLines = readFileSync(expectedPath, 'utf-8').trim().split(/\r?\n/)
      expect(rawLines).toHaveLength(2)

      const loaded = readCuaClockTraces(scaleDir)
      expect(loaded).toHaveLength(2)
      expect(loaded[0].shortcutBypassed).toBe(true)
      expect(loaded[1].inferMs).toBe(120)

      const summary = summarizeCuaClockTraces(loaded, expectedPath)
      expect(summary.count).toBe(2)
      expect(summary.shortcutBypassCount).toBe(1)
      expect(summary.shortcutBypassRate).toBe(0.5)
      expect(summary.frameSkippedCount).toBe(1)
      expect(summary.avgObserveMs).toBe(7)
      expect(summary.avgInferMs).toBe(60)
      expect(summary.telemetryPath).toBe(expectedPath)
    })
  })

  // ==========================================================================
  // Bridge Layer: WinNativeMcpBridge + FreefallMcpBridge
  // ==========================================================================
  describe('WinNativeMcpBridge & FreefallMcpBridge', () => {
    it('detects configurable binary path / SCALE_WIN_NATIVE_BIN and falls back safely to dry-run', async () => {
      const detected = detectWinNativeBinaryPath({
        env: { [WIN_NATIVE_BIN_ENV]: 'C:\\tools\\win_native_mcp.exe' },
        fileExists: (p) => p === 'C:\\tools\\win_native_mcp.exe',
      })
      expect(detected).toBe('C:\\tools\\win_native_mcp.exe')

      // Even when binary exists, enableLive defaults to false -> safe offline dry-run
      const dryBridge = new WinNativeMcpBridge({
        binaryPath: 'C:\\tools\\win_native_mcp.exe',
        fileExists: () => true,
      })
      expect(dryBridge.isLiveEnabled()).toBe(false)

      const probe = await dryBridge.probe()
      expect(probe.available).toBe(true)
      expect(probe.mode).toBe('dry-run')
      expect(probe.capabilities).toEqual([...WIN_NATIVE_MCP_TOOLS])

      const act = await dryBridge.executeAction({ type: 'click', coordinate: [100, 120] })
      expect(act.success).toBe(true)
      expect(act.dryRun).toBe(true)
    })

    it('invokes injected MCP transport with WinNative protocol schema and strips password values', async () => {
      const { transport, calls } = createMockMcpTransport()
      const bridge = new WinNativeMcpBridge({ transport })

      const probe = await bridge.probe()
      expect(probe.mode).toBe('mock')
      expect(probe.screenBounds.width).toBe(2560)
      expect(probe.foregroundWindow?.processName).toBe('chrome.exe')
      expect(probe.foregroundWindow?.isBrowser).toBe(true)

      const uia = await bridge.inspectAccessibilityTree({ interactiveOnly: true })
      expect(uia.tableId).toBe('tbl-101')
      expect(uia.nodes).toHaveLength(2)
      expect(uia.nodes[0].name).toBe('Search')
      // Password field value isolation
      expect(uia.nodes[1].isPassword).toBe(true)
      expect(uia.nodes[1].value).toBeUndefined()

      const frame = await bridge.captureScreen({ maxWidth: 1600 })
      expect(frame.data).toBe('fake-jpeg-frame-v1')
      expect(frame.width).toBe(1600)

      const uiaExec = await bridge.executeAction({
        type: 'uia_action',
        tableId: 'tbl-101',
        elementId: 1,
        uiaAction: 'press',
        expectedRole: 'Button',
        expectedName: 'Search',
      })
      expect(uiaExec.success).toBe(true)
      expect(uiaExec.dispatchedTool).toBe('ui_action')

      const clickExec = await bridge.executeAction({ type: 'click', coordinate: [150, 220] })
      expect(clickExec.success).toBe(true)
      expect(clickExec.dispatchedTool).toBe('background_input')

      expect(calls.map((c) => c.name)).toEqual([
        'system_info',
        'ui_elements',
        'screenshot',
        'ui_action',
        'background_input',
      ])
    })

    it('provides FreefallMcpBridge descriptor and offline dry-run + mock transport support', async () => {
      expect(FREEFALL_MCP_DESCRIPTOR.command).toBe('freefall')
      expect(FREEFALL_MCP_DESCRIPTOR.args).toEqual(['mcp'])
      expect(FREEFALL_MCP_DESCRIPTOR.tools).toContain('freefall_act')

      const dryFreefall = new FreefallMcpBridge({ mode: 'dry-run' })
      const probe = await dryFreefall.probe()
      expect(probe.bridgeName).toBe('freefall-mcp')
      expect(probe.mode).toBe('dry-run')

      const dryRes = await dryFreefall.executeAction({ type: 'key', shortcut: 'cmd+r' })
      expect(dryRes.success).toBe(true)
      expect(dryRes.dryRun).toBe(true)
      expect(dryRes.message).toContain('press cmd+r')

      const { transport, calls } = createMockMcpTransport()
      const liveMockFreefall = new FreefallMcpBridge({ mode: 'background', transport })
      const exec = await liveMockFreefall.executeAction({
        type: 'uia_action',
        elementId: 3,
        uiaAction: 'press',
      })
      expect(exec.success).toBe(true)
      expect(exec.dispatchedTool).toBe('freefall_act')
      expect(calls[0]).toEqual({ name: 'freefall_act', args: { commands: 'press #3' } })
    })
  })

  // ==========================================================================
  // Upgraded CUACapability + PlaywrightComputerCapability End-to-End Integration
  // ==========================================================================
  describe('CUACapability & PlaywrightComputerCapability integration', () => {
    it('preserves backward-compatible CapabilityRegistry & IComputerCapability signature', async () => {
      const registry = new CapabilityRegistry(eventBus)
      const computer = registry.getComputer()
      expect(computer).not.toBeNull()
      expect(computer!.name).toBe('cua')
      expect(await computer!.initialize()).toBe(true)

      const ok = await computer!.execute({ type: 'click', coordinate: [200, 300] })
      expect(ok.success).toBe(true)

      const bad = await computer!.execute({ type: 'click', coordinate: [-10, 50] })
      expect(bad.success).toBe(false)
      expect(bad.error).toContain('Invalid coordinate')
    })

    it('runs perceiveHybrid with UIA-first dedupe and skips VLM detector on unchanged frames', async () => {
      const scaleDir = join(tempRoot, '.scale')
      const uiaNodes: UIANode[] = [
        {
          id: 1,
          role: 'Button',
          name: 'Deploy',
          bounds: { x: 300, y: 200, width: 120, height: 44 },
        },
      ]
      const { bridge } = createFakeDesktopBridge({
        uiaNodes,
        frames: ['same-screen-frame', 'same-screen-frame', 'changed-screen-frame'],
      })

      const visionDetector = vi.fn(async (): Promise<VisionBox[]> => [
        // Overlaps UIA Deploy button -> should be dropped
        { id: 'dup', label: 'Deploy', bounds: { x: 300, y: 200, width: 120, height: 44 } },
        // Distinct visual icon -> should be kept
        { id: 'canvas-dot', label: 'Status Dot', bounds: { x: 800, y: 500, width: 24, height: 24 } },
      ])

      const cua = new CUACapability(
        eventBus,
        { enabled: true, safetyMode: 'strict' },
        { bridge, scaleDir, visionDetector }
      )
      await cua.initialize()

      // First perception: frame changed -> VLM runs, duplicate vision box dropped
      const p1 = await cua.perceiveHybrid()
      expect(p1.success).toBe(true)
      expect(p1.data!.vlmSkipped).toBe(false)
      expect(p1.data!.uiaCount).toBe(1)
      expect(p1.data!.visionKeptCount).toBe(1)
      expect(p1.data!.visionDroppedCount).toBe(1)
      expect(visionDetector).toHaveBeenCalledTimes(1)

      // Second perception: identical frame -> FrameChangeGate skips VLM (0 vision tokens)
      const p2 = await cua.perceiveHybrid()
      expect(p2.success).toBe(true)
      expect(p2.data!.vlmSkipped).toBe(true)
      expect(p2.data!.frameDecision?.skippedFrames).toBe(1)
      expect(visionDetector).toHaveBeenCalledTimes(1)

      // Third perception: screen changed -> VLM runs again
      const p3 = await cua.perceiveHybrid()
      expect(p3.success).toBe(true)
      expect(p3.data!.vlmSkipped).toBe(false)
      expect(visionDetector).toHaveBeenCalledTimes(2)
    })

    it('bypasses planner via executeIntent on instant shortcuts, enforces browser guard, safety gate, and double-Esc stop', async () => {
      const scaleDir = join(tempRoot, '.scale')
      const { bridge, executedActions } = createFakeDesktopBridge({
        appName: 'chrome.exe',
        isBrowser: true,
      })

      const planner = vi.fn(async () => ({
        type: 'click' as const,
        coordinate: [640, 360] as [number, number],
      }))

      const cua = new CUACapability(
        eventBus,
        { enabled: true, safetyMode: 'strict' },
        { bridge, scaleDir, planner }
      )
      await cua.initialize()

      // 1. Instant shortcut in browser -> planner NOT called
      const reloadRes = await cua.executeIntent('reload', { activeAppName: 'chrome.exe', isBrowser: true, platform: 'win32' })
      expect(reloadRes.success).toBe(true)
      expect(reloadRes.data!.shortcutBypassed).toBe(true)
      expect(reloadRes.data!.plannerCalls).toBe(0)
      expect(planner).toHaveBeenCalledTimes(0)
      expect(executedActions).toHaveLength(1)
      expect(executedActions[0].shortcut).toBe('ctrl+r')

      // 2. Browser-only shortcut in non-browser app -> does NOT bypass; falls back to planner
      const nonBrowserReload = await cua.executeIntent('reload', { activeAppName: 'notepad.exe', isBrowser: false })
      expect(nonBrowserReload.success).toBe(true)
      expect(nonBrowserReload.data!.shortcutBypassed).toBe(false)
      expect(nonBrowserReload.data!.plannerCalls).toBe(1)
      expect(planner).toHaveBeenCalledTimes(1)

      // 3. High-risk intent blocked without explicit confirmation
      const sendBlocked = await cua.executeIntent('send email to customer', { activeAppName: 'chrome.exe', isBrowser: true })
      expect(sendBlocked.success).toBe(false)
      expect(sendBlocked.data!.requiresConfirmation).toBe(true)
      expect(sendBlocked.data!.riskCategory).toBe('send_message_or_email')
      expect(planner).toHaveBeenCalledTimes(1)

      // Confirmed high-risk intent proceeds
      const sendConfirmed = await cua.executeIntent('send email to customer', {
        activeAppName: 'chrome.exe',
        isBrowser: true,
        confirmed: true,
      })
      expect(sendConfirmed.success).toBe(true)
      expect(planner).toHaveBeenCalledTimes(2)

      // 4. Double-Esc within 1000ms halts ALL subsequent execute / executeIntent calls
      expect(cua.recordEscapeKey(5000).triggered).toBe(false)
      expect(cua.recordEscapeKey(5400).triggered).toBe(true)

      const haltedIntent = await cua.executeIntent('scroll down', { isBrowser: true })
      expect(haltedIntent.success).toBe(false)
      expect(haltedIntent.data!.blockedByEmergencyStop).toBe(true)

      const haltedClick = await cua.execute({ type: 'click', coordinate: [100, 100] })
      expect(haltedClick.success).toBe(false)
      expect(haltedClick.error).toContain('Emergency stop')

      // Reset clears emergency stop latch
      cua.resetEmergencyStop()
      const resumed = await cua.executeIntent('scroll down', { isBrowser: true })
      expect(resumed.success).toBe(true)
      expect(resumed.data!.shortcutBypassed).toBe(true)

      // 5. Verify 6-clock telemetry summary & persisted JSONL file
      const summary = cua.getTelemetrySummary()
      expect(summary.count).toBeGreaterThanOrEqual(6)
      expect(summary.shortcutBypassCount).toBe(2)
      expect(summary.telemetryPath).toBe(getCuaClockTelemetryPath(scaleDir))
      expect(existsSync(summary.telemetryPath!)).toBe(true)

      const traces = readCuaClockTraces(scaleDir)
      expect(traces.length).toBe(summary.count)
      expect(traces.some((t) => t.shortcutBypassed === true)).toBe(true)
    })

    it('supports PlaywrightComputerCapability with safety checks, emergency stop, and browser shortcuts', async () => {
      const scaleDir = join(tempRoot, '.scale')
      const pw = new PlaywrightComputerCapability(
        eventBus,
        { enabled: true, safetyMode: 'strict' },
        { scaleDir }
      )
      expect(await pw.initialize()).toBe(true)

      const newTab = await pw.executeIntent('new tab', { platform: 'win32' })
      expect(newTab.success).toBe(true)
      expect(newTab.data!.shortcutBypassed).toBe(true)
      expect(newTab.data!.action?.shortcut).toBe('ctrl+t')

      const destructive = await pw.execute({ type: 'key', keys: ['Alt', 'F4'] })
      expect(destructive.success).toBe(false)
      expect(destructive.error).toContain('Destructive shortcut')

      pw.recordEscapeKey(100)
      pw.recordEscapeKey(500)
      const halted = await pw.execute({ type: 'click', coordinate: [50, 50] })
      expect(halted.success).toBe(false)

      pw.resetEmergencyStop()
      expect((await pw.execute({ type: 'click', coordinate: [50, 50] })).success).toBe(true)
      expect(pw.getTelemetrySummary().count).toBeGreaterThanOrEqual(2)
    })
  })
})
