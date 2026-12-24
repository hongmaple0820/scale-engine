import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  LinuxDesktopBridge,
  MAC_NATIVE_TOOLS,
  MacNativeBridge,
  buildPlatformOpenHint,
  createCrossOsDesktopBridge,
  diagnoseOsControlReadiness,
  getCrossOsFallbackChain,
  getOsWorkflowProfile,
  isGlobalMacShortcut,
  isSecureMacAxElement,
  explainMacPermissionError,
  normalizeCrossOsPath,
} from '../../src/capabilities/OsPlatformProfile.js'
import { ComputerSafetyGuard } from '../../src/capabilities/ComputerControlProtocol.js'
import { CUACapability } from '../../src/capabilities/ComputerCapability.js'
import type { IDesktopBridge, IMcpBridgeTransport } from '../../src/capabilities/WinNativeBridge.js'
import { EventBus } from '../../src/core/eventBus.js'
import { openSafeExternalUrl } from '../../src/core/ExternalUrlOpener.js'
import { Doctor } from '../../src/api/doctor.js'
import { safeRmSync } from '../helpers/fs.js'
import {
  DEFAULT_PERSONA_ADDRESSING,
  STANDARDS_TEMPLATES,
  extractPersonaAddressing,
  filterProjectTemplates,
  renderStandardsTemplate,
  upsertPersonaAddressing,
} from '../../dashboard/mcp-app/src/utils/standardsTemplates.js'

describe('Cross-OS Platform Profile, Bridges & Readiness Diagnostics', () => {
  it('builds accurate OS workflow profiles for Windows, macOS, Linux Wayland/X11/Headless, and WSL', () => {
    const win = getOsWorkflowProfile({ platform: 'win32' })
    expect(win.os).toBe('windows')
    expect(win.primaryModifier).toBe('ctrl')
    expect(win.preferredDesktopBridge).toBe('win-native-mcp')
    expect(win.exeSuffix).toBe('.exe')

    const mac = getOsWorkflowProfile({ platform: 'darwin' })
    expect(mac.os).toBe('macos')
    expect(mac.primaryModifier).toBe('cmd')
    expect(mac.preferredDesktopBridge).toBe('mac-native')
    expect(mac.displayServer).toBe('quartz')

    const wayland = getOsWorkflowProfile({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' } })
    expect(wayland.displayServer).toBe('wayland')
    expect(wayland.clipboardTools[0]).toContain('wl-copy')

    const x11 = getOsWorkflowProfile({ platform: 'linux', env: { DISPLAY: ':0' } })
    expect(x11.displayServer).toBe('x11')

    const headless = getOsWorkflowProfile({ platform: 'linux', env: {}, osRelease: '6.8.0-generic' })
    expect(headless.displayServer).toBe('headless')
    expect(headless.isWsl).toBe(false)

    const wsl = getOsWorkflowProfile({ platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu' }, osRelease: '5.15.153-microsoft-standard-WSL2' })
    expect(wsl.isWsl).toBe(true)
    expect(wsl.openUrlCommand).toBe('wslview')
  })

  it('diagnoses cross-OS control readiness and routes createCrossOsDesktopBridge by OS', async () => {
    const winReady = diagnoseOsControlReadiness({
      platform: 'win32',
      winNativeBinaryPath: 'C:\\fake\\win-native-mcp.exe',
      fileExists: p => p === 'C:\\fake\\win-native-mcp.exe',
      commandExists: () => false,
    })
    expect(winReady.ready).toBe(true)
    expect(winReady.recommendedBridge).toBe('win-native-mcp')

    const macReady = diagnoseOsControlReadiness({
      platform: 'darwin',
      commandExists: cmd => cmd === 'osascript' || cmd === 'screencapture',
    })
    expect(macReady.ready).toBe(true)
    expect(macReady.recommendedBridge).toBe('mac-native')

    const linuxHeadless = diagnoseOsControlReadiness({
      platform: 'linux',
      env: {},
      commandExists: () => false,
    })
    expect(linuxHeadless.ready).toBe(false)
    expect(linuxHeadless.displayServer).toBe('headless')

    expect(createCrossOsDesktopBridge({ platform: 'win32' }).name).toBe('win-native-mcp')
    expect(createCrossOsDesktopBridge({ platform: 'darwin' }).name).toBe('mac-native')
    expect(createCrossOsDesktopBridge({ platform: 'linux', env: { DISPLAY: ':0' } }).name).toBe('linux-desktop')
    expect(createCrossOsDesktopBridge({ preferFreefall: true }).name).toBe('freefall-mcp')
    expect(getCrossOsFallbackChain('darwin')).toEqual(['mac-native', 'freefall-mcp'])
    expect(normalizeCrossOsPath('src/a/b.ts', 'win32')).toBe('src\\a\\b.ts')
    expect(buildPlatformOpenHint('https://example.com', 'darwin')).toContain('open ')
  })

  it('enforces macOS AXSecureTextField password isolation, shortcut guards, and Linux headless safety', async () => {
    expect(isSecureMacAxElement('AXSecureTextField')).toBe(true)
    expect(isSecureMacAxElement('AXTextField', 'AXSecureTextField')).toBe(true)
    expect(isSecureMacAxElement('AXButton')).toBe(false)
    expect(isGlobalMacShortcut('cmd+space')).toBe(true)
    expect(isGlobalMacShortcut('cmd+c')).toBe(false)
    expect(explainMacPermissionError('Error -1743 not authorized to send Apple events')).toContain('Automation')

    const macBridge = new MacNativeBridge({ enableLive: false })
    const macProbe = await macBridge.probe()
    expect(macProbe.available).toBe(true)
    expect(macProbe.mode).toBe('dry-run')

    const linuxHeadlessBridge = new LinuxDesktopBridge({ env: {} })
    const headlessProbe = await linuxHeadlessBridge.probe()
    expect(headlessProbe.available).toBe(false)
    expect(headlessProbe.mode).toBe('unavailable')
    const blocked = await linuxHeadlessBridge.executeAction({ type: 'click', coordinate: [10, 10] })
    expect(blocked.success).toBe(false)
    expect(blocked.error).toContain('headless')

    // Explicit offline safe dry-run mode (used by CapabilityRegistry default bridge) stays available on headless Linux
    const linuxDryRunBridge = new LinuxDesktopBridge({ env: {}, enableLive: false })
    const dryProbe = await linuxDryRunBridge.probe()
    expect(dryProbe.available).toBe(true)
    expect(dryProbe.mode).toBe('dry-run')
    const dryExec = await linuxDryRunBridge.executeAction({ type: 'click', coordinate: [200, 300] })
    expect(dryExec.success).toBe(true)
    expect(dryExec.dryRun).toBe(true)
    const explicitDryExec = await linuxHeadlessBridge.executeAction({ type: 'click', coordinate: [10, 10], dryRun: true })
    expect(explicitDryExec.success).toBe(true)
    expect(explicitDryExec.dryRun).toBe(true)
  })

  it('aligns MacNativeBridge tool names & schemas with local-mcp-hub mac-control (mac_window, region obj, act_batch)', async () => {
    expect(MAC_NATIVE_TOOLS).toContain('mac_window')
    expect(MAC_NATIVE_TOOLS).not.toContain('mac_windows' as unknown as string)

    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const transport: IMcpBridgeTransport = {
      kind: 'injected',
      async initialize() {
        return { protocolVersion: '2025-03-26', serverInfo: { name: 'mac-control-mock', version: '1.0.0' } }
      },
      async listTools() {
        return [...MAC_NATIVE_TOOLS]
      },
      async callTool(name, args) {
        calls.push({ name, args })
        if (name === 'mac_screenshot') {
          return {
            isError: false,
            content: [
              { type: 'image', data: 'mac-img-b64', mimeType: 'image/jpeg' },
              { type: 'text', text: JSON.stringify({ width: 300, height: 200, origin: { x: 10, y: 20 }, clickScale: 1 }) },
            ],
          }
        }
        return { isError: false, content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] }
      },
      async close() {},
    }

    const mac = new MacNativeBridge({
      enableLive: true,
      transport,
      defaultWindow: { title: 'Safari', processName: 'Safari', isBrowser: true, foreground: true },
    })

    const shot = await mac.captureScreen({ region: [10, 20, 300, 200], maxWidth: 1200 })
    expect(shot.origin).toEqual([10, 20])
    expect(shot.scale).toBe(1)
    expect(calls[0]).toEqual({
      name: 'mac_screenshot',
      args: { region: { x: 10, y: 20, width: 300, height: 200 }, max_width: 1200 },
    })

    const batchRes = await mac.executeAction({
      type: 'act_batch',
      steps: [
        { type: 'focus_window', query: 'Docs' },
        { type: 'uia_action', elementPath: '1.3.2', uiaAction: 'press', expectedRole: 'AXButton', expectedName: 'Submit' },
        { type: 'scroll', coordinate: [400, 300], delta: -5 },
        { type: 'key', shortcut: 'cmd+l' },
        { type: 'clipboard_set', text: 'hello' },
      ],
    })
    expect(batchRes.success).toBe(true)
    expect(batchRes.dispatchedTool).toBe('mac_act_batch')

    const dispatched = calls.slice(1)
    expect(dispatched.map(c => c.name)).toEqual(['mac_window', 'mac_ui_action', 'mac_mouse', 'mac_keyboard', 'mac_clipboard'])
    expect(dispatched[0]?.args).toMatchObject({ action: 'focus', app: 'Safari', title: 'Docs' })
    expect(dispatched[1]?.args).toMatchObject({ action: 'press', path: '1.3.2', expected_role: 'AXButton', expected_name: 'Submit' })
    expect(dispatched[2]?.args).toMatchObject({ action: 'scroll', direction: 'down', amount: 5, x: 400, y: 300 })
    expect(dispatched[3]?.args).toMatchObject({ action: 'hotkey', key: 'cmd+l', target_app: 'Safari' })
    expect(dispatched[4]?.args).toMatchObject({ action: 'set', text: 'hello' })
  })

  it('enforces Freefall 3-mode control (dry-run/guide/drive) and fail-closed PID+startTime Private window binding', async () => {
    const guard = new ComputerSafetyGuard({ controlMode: 'guide' })
    const guideRefused = guard.evaluate({ type: 'click', coordinate: [100, 100], confirmed: true })
    expect(guideRefused.allowed).toBe(false)
    expect(guideRefused.blockedByGuideMode).toBe(true)
    // Read-only / non-input actions remain allowed in guide mode
    expect(guard.evaluate({ type: 'clipboard_get' }).allowed).toBe(true)

    let activeWin = { hwnd: 10, pid: 7777, startTime: 1700000100000, title: 'Notes', processName: 'Notes', isBrowser: false, foreground: true }
    let screenCaptures = 0
    const executedDryFlags: Array<boolean | undefined> = []
    const bridge: IDesktopBridge = {
      name: 'mock-freefall-private',
      async probe() {
        return {
          available: true,
          bridgeName: 'mock-freefall-private',
          mode: 'mock',
          platform: 'win32',
          screenBounds: { x: 0, y: 0, width: 1920, height: 1080 },
          foregroundWindow: activeWin,
          capabilities: ['ui_elements', 'screenshot'],
        }
      },
      async inspectAccessibilityTree() {
        return { tableId: 't1', window: activeWin, nodes: [], capturedAtMs: Date.now(), observeMs: 1, dryRun: false }
      },
      async captureScreen() {
        screenCaptures += 1
        return { data: 'frame', mimeType: 'image/jpeg', width: 100, height: 100, capturedAtMs: Date.now(), observeMs: 1, dryRun: false }
      },
      async executeAction(a) {
        executedDryFlags.push(a.dryRun)
        return { success: true, dryRun: Boolean(a.dryRun), dispatchMs: 1, appResponseMs: 1 }
      },
    }

    const cua = new CUACapability(
      new EventBus(),
      { enabled: true, provider: 'cua', safetyMode: 'strict' },
      { bridge, controlMode: 'dry-run', privateBinding: { pid: 7777, startTime: 1700000100000 } },
    )
    await cua.initialize()

    // dry-run mode forces dryRun: true even when caller passes dryRun: false
    const dryRes = await cua.execute({ type: 'click', coordinate: [120, 120], dryRun: false })
    expect(dryRes.success).toBe(true)
    expect(executedDryFlags[0]).toBe(true)

    // Switch to drive mode -> succeeds while PID & startTime match (both perceive and instant-shortcut executeIntent)
    cua.setControlMode('drive')
    const okPerceive = await cua.perceiveHybrid()
    expect(okPerceive.success).toBe(true)
    expect(screenCaptures).toBe(1)

    const okIntent = await cua.executeIntent('scroll down')
    expect(okIntent.success).toBe(true)
    expect(okIntent.data?.shortcutBypassed).toBe(true)

    // Simulate PID reuse (same PID, different startTime) -> fail closed BEFORE capturing frame!
    activeWin = { ...activeWin, startTime: 1700000999999 }
    const reusedPerceive = await cua.perceiveHybrid()
    expect(reusedPerceive.success).toBe(false)
    expect(reusedPerceive.error).toContain('start_time mismatch')
    expect(screenCaptures).toBe(1) // zero foreign frame captured!

    const reusedExec = await cua.execute({ type: 'click', coordinate: [120, 120] })
    expect(reusedExec.success).toBe(false)
    expect(reusedExec.error).toContain('start_time mismatch')
  })

  it('routes ExternalUrlOpener to wslview in WSL and surfaces OS control + Hybrid E2E in Doctor', async () => {
    const invoked: Array<{ cmd: string; args: string[] }> = []
    const fakeExecFile = ((cmd: string, args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
      invoked.push({ cmd, args })
      cb(null)
    }) as unknown as Parameters<typeof openSafeExternalUrl>[1] extends infer D ? (D extends { execFileFn?: infer F } ? F : never) : never

    const wslRes = await openSafeExternalUrl('https://github.com/hongmaple0820/scale-engine', {
      platform: 'linux',
      env: { WSL_DISTRO_NAME: 'Ubuntu' },
      commandExists: cmd => cmd === 'wslview',
      execFileFn: fakeExecFile,
    })
    expect(wslRes.ok).toBe(true)
    expect(invoked[0]?.cmd).toBe('wslview')

    const tempProj = mkdtempSync(join(tmpdir(), 'scale-doctor-os-'))
    try {
      const doctor = new Doctor(tempProj, '.scale', {
        diagnoseOsControlReadinessImpl: () => diagnoseOsControlReadiness({
          platform: 'darwin',
          commandExists: cmd => cmd === 'osascript' || cmd === 'screencapture',
        }),
      })
      const report = await doctor.diagnose()
      expect(report.osControl?.os).toBe('macos')
      expect(report.osControl?.ready).toBe(true)
      expect(report.hybridE2e?.nodeCompatible).toBeTypeOf('boolean')
      expect(report.checks.some(c => c.name === 'OS Desktop Control' && c.optional === true)).toBe(true)
      expect(report.checks.some(c => c.name === 'Hybrid AI E2E Runtime' && c.optional === true)).toBe(true)
    } finally {
      safeRmSync(tempProj)
    }
  })
})

describe('Standards Templates & Persona Addressing (Agent + User Callsigns)', () => {
  it('provides 8 persona templates, 28 categorized project templates, keyword filtering, and idempotent addressing upsert', () => {
    const personas = STANDARDS_TEMPLATES.filter(t => t.scope === 'global')
    const projects = STANDARDS_TEMPLATES.filter(t => t.scope === 'project')
    expect(personas.length).toBeGreaterThanOrEqual(8)
    expect(projects.length).toBeGreaterThanOrEqual(28)
    expect(projects.some(t => t.group === 'language' && t.id === 'project-rust-systems')).toBe(true)
    expect(projects.some(t => t.group === 'business' && t.id === 'project-ecommerce-fintech')).toBe(true)
    expect(projects.some(t => t.group === 'architecture' && t.id === 'project-hybrid-ai-e2e')).toBe(true)
    expect(filterProjectTemplates(projects, 'all', 'Rust').some(t => t.id === 'project-rust-systems')).toBe(true)
    expect(filterProjectTemplates(projects, 'business', '支付').some(t => t.id === 'project-ecommerce-fintech')).toBe(true)

    const rendered = renderStandardsTemplate(personas[0]!, { agentName: '枫影', userTitle: '枫哥' })
    expect(rendered).toContain('Agent 称呼：枫影')
    expect(rendered).toContain('用户称呼：枫哥')
    expect(rendered).not.toContain('{{agentName}}')
    expect(rendered).not.toContain('{{userTitle}}')

    const extracted = extractPersonaAddressing(rendered)
    expect(extracted).toEqual({ agentName: '枫影', userTitle: '枫哥' })

    // Idempotent upsert: updating twice does NOT duplicate section or parentheses
    const once = upsertPersonaAddressing('# 个人规范\n\n## 红线\n- 保持简洁', { agentName: '小枫', userTitle: '老板' })
    const twice = upsertPersonaAddressing(once, { agentName: '贾维斯', userTitle: '主程' })
    expect(twice.match(/## 称呼与协作约定/g)).toHaveLength(1)
    expect(extractPersonaAddressing(twice)).toEqual({ agentName: '贾维斯', userTitle: '主程' })
    expect(DEFAULT_PERSONA_ADDRESSING.agentName.length).toBeGreaterThan(0)
  })
})
