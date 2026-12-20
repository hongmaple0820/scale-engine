// SCALE Engine — Hybrid Computer Control Capability Implementation (P2)
// Accessibility-First + Freefall Patterns + WinNative/Freefall Bridges
// Preserves backward-compatible IComputerCapability contract while upgrading
// CUACapability and PlaywrightComputerCapability to real hybrid CUA execution.

import type { IEventBus } from '../core/eventBus.js'
import type { CapabilityResult, IComputerCapability, CapabilityConfig } from './types.js'
import {
  ComputerSafetyGuard,
  FrameChangeGate,
  dedupePerceptionElements,
  getCuaClockTelemetryPath,
  recordCuaClockTrace,
  summarizeCuaClockTraces,
  tryInstantShortcut,
  type ComputerControlMode,
  type CuaClockTrace,
  type CuaTelemetrySummary,
  type EscapeKeyResult,
  type FrameGateDecision,
  type HybridPerceptionElement,
  type InstantShortcutContext,
  type InstantShortcutMatch,
  type PrivateWindowBinding,
  type ScreenBounds,
  type UIANode,
  type VisionBox,
} from './ComputerControlProtocol.js'
import {
  FreefallMcpBridge,
  type DesktopBridgeAction,
  type DesktopBridgeActionResult,
  type DesktopBridgeProbeResult,
  type DesktopWindowSummary,
  type IDesktopBridge,
  type InspectAccessibilityTreeOptions,
  type CaptureScreenOptions,
} from './WinNativeBridge.js'
import {
  createCrossOsDesktopBridge,
  diagnoseOsControlReadiness,
  getOsWorkflowProfile,
  type OsControlReadinessReport,
  type OsDetectOptions,
  type OsWorkflowProfile,
} from './OsPlatformProfile.js'

// ============================================================================
// Public Types & Options
// ============================================================================

export interface CUAExecuteAction {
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
  elementPath?: string
  app?: string
  uiaAction?: 'press' | 'focus' | 'set_value'
  expectedRole?: string
  expectedName?: string
  targetRole?: string
  targetName?: string
  hwnd?: number
  query?: string
  ms?: number
  steps?: CUAExecuteAction[]
  dragSteps?: number
  foreground?: boolean
  stopOnError?: boolean
  isPasswordField?: boolean
  intentText?: string
  confirmed?: boolean
  dryRun?: boolean
}

export interface CUACapabilityOptions {
  bridge?: IDesktopBridge
  safetyGuard?: ComputerSafetyGuard
  controlMode?: ComputerControlMode
  privateBinding?: PrivateWindowBinding | null
  frameGate?: FrameChangeGate
  scaleDir?: string
  screenBounds?: ScreenBounds
  doubleEscWindowMs?: number
  /** Optional VLM/grounding hook invoked only when FrameChangeGate detects a changed frame. */
  visionDetector?: (frame: {
    data: Buffer | string
    mimeType: string
    width: number
    height: number
    frameHash: string
  }) => Promise<VisionBox[]>
  /** Optional planner hook invoked when `executeIntent()` does not hit a 1ms instant shortcut. */
  planner?: (input: {
    intentText: string
    context: ExecuteIntentContext
    perception?: HybridPerceptionSnapshot
  }) => Promise<CUAExecuteAction | null>
}

export interface PerceiveHybridOptions {
  hwnd?: number
  query?: string
  role?: string
  interactiveOnly?: boolean
  maxDepth?: number
  limit?: number
  captureOptions?: CaptureScreenOptions
  visionBoxes?: VisionBox[]
  iouThreshold?: number
  skipFrameCapture?: boolean
}

export interface HybridPerceptionSnapshot {
  tableId?: string
  window?: DesktopWindowSummary
  uiaNodes: UIANode[]
  visionBoxes: VisionBox[]
  elements: HybridPerceptionElement[]
  uiaCount: number
  visionInputCount: number
  visionKeptCount: number
  visionDroppedCount: number
  frameDecision?: FrameGateDecision
  vlmSkipped: boolean
  observeMs: number
  inferMs: number
}

export interface ExecuteIntentContext extends InstantShortcutContext {
  confirmed?: boolean
  targetRole?: string
  targetName?: string
  isPasswordField?: boolean
  perceiveBeforePlan?: boolean
  dryRun?: boolean
}

export interface ExecuteIntentResult {
  intentText: string
  shortcutBypassed: boolean
  plannerCalls: number
  shortcut?: InstantShortcutMatch
  action?: CUAExecuteAction
  bridgeResult?: DesktopBridgeActionResult
  requiresConfirmation?: boolean
  riskCategory?: string
  blockedByEmergencyStop?: boolean
  blockedByUserInterrupt?: boolean
  blockedByGuideMode?: boolean
  blockedByPrivateBinding?: boolean
  clockTrace: CuaClockTrace
}

// ============================================================================
// Helper: Safe Bridge Factory
// ============================================================================

function createDefaultDesktopBridge(): IDesktopBridge {
  return createCrossOsDesktopBridge({ enableLive: false })
}

// ============================================================================
// CUACapability (Upgraded Hybrid CUA)
// ============================================================================

export class CUACapability implements IComputerCapability {
  readonly name = 'cua'
  readonly category = 'computer' as const
  private readonly eventBus: IEventBus
  private readonly config: CapabilityConfig['computer']
  private readonly bridge: IDesktopBridge
  private readonly safetyGuard: ComputerSafetyGuard
  private readonly frameGate: FrameChangeGate
  private readonly scaleDir?: string
  private readonly visionDetector?: CUACapabilityOptions['visionDetector']
  private readonly planner?: CUACapabilityOptions['planner']
  private readonly clockTraces: CuaClockTrace[] = []
  private lastProbe: DesktopBridgeProbeResult | null = null
  private lastWindow: DesktopWindowSummary | undefined

  constructor(
    eventBus: IEventBus,
    config: CapabilityConfig['computer'],
    options: CUACapabilityOptions = {}
  ) {
    this.eventBus = eventBus
    this.config = config
    this.bridge = options.bridge ?? createDefaultDesktopBridge()
    this.safetyGuard = options.safetyGuard ?? new ComputerSafetyGuard({
      safetyMode: config.safetyMode,
      controlMode: options.controlMode,
      privateBinding: options.privateBinding,
      screenBounds: options.screenBounds,
      doubleEscWindowMs: options.doubleEscWindowMs,
    })
    this.frameGate = options.frameGate ?? new FrameChangeGate()
    this.scaleDir = options.scaleDir
    this.visionDetector = options.visionDetector
    this.planner = options.planner
  }

  isAvailable(): boolean {
    return this.config.enabled
  }

  async initialize(): Promise<boolean> {
    if (!this.config.enabled) return false
    const probe = await this.bridge.probe()
    this.lastProbe = probe
    if (probe.foregroundWindow) {
      this.lastWindow = probe.foregroundWindow
    }
    if (probe.screenBounds.width > 0 && probe.screenBounds.height > 0) {
      this.safetyGuard.setScreenBounds({
        minX: probe.screenBounds.x,
        minY: probe.screenBounds.y,
        maxX: probe.screenBounds.x + probe.screenBounds.width,
        maxY: probe.screenBounds.y + probe.screenBounds.height,
      })
    }
    return probe.available
  }

  async shutdown(): Promise<void> {
    if (this.bridge.close) {
      await this.bridge.close()
    }
  }

  getBridge(): IDesktopBridge {
    return this.bridge
  }

  getSafetyGuard(): ComputerSafetyGuard {
    return this.safetyGuard
  }

  getFrameGate(): FrameChangeGate {
    return this.frameGate
  }

  getLastProbe(): DesktopBridgeProbeResult | null {
    return this.lastProbe
  }

  getOsProfile(options?: OsDetectOptions): OsWorkflowProfile {
    return getOsWorkflowProfile(options)
  }

  diagnoseOsReadiness(options?: OsDetectOptions): OsControlReadinessReport {
    return diagnoseOsControlReadiness(options)
  }

  getControlMode(): ComputerControlMode {
    return this.safetyGuard.getControlMode()
  }

  setControlMode(mode: ComputerControlMode): void {
    this.safetyGuard.setControlMode(mode)
  }

  bindPrivateWindow(binding: PrivateWindowBinding): void {
    this.safetyGuard.bindPrivateTarget(binding)
  }

  clearPrivateWindow(): void {
    this.safetyGuard.clearPrivateTarget()
  }

  getPrivateWindowBinding(): PrivateWindowBinding | null {
    return this.safetyGuard.getPrivateTarget()
  }

  /**
   * Records an Escape key press into the EmergencyStopLatch.
   * Double-Esc within 1000ms halts all subsequent automation actions until resetEmergencyStop().
   */
  recordEscapeKey(nowMs?: number): EscapeKeyResult {
    const result = this.safetyGuard.recordEscapeKey(nowMs)
    if (result.triggered) {
      this.emitSafeEvent('tool.blocked', {
        capability: this.name,
        reason: 'double_esc_emergency_stop',
        elapsedMs: result.elapsedMs,
      })
    }
    return result
  }

  /**
   * Pauses automation when human mouse/keyboard input is detected.
   */
  triggerUserInterrupt(reason?: string, nowMs?: number): void {
    this.safetyGuard.triggerUserInterrupt(reason, nowMs)
    this.emitSafeEvent('tool.blocked', {
      capability: this.name,
      reason: reason ?? 'user_interrupt',
    })
  }

  /**
   * Clears emergency stop halt and user-interrupt pause states.
   */
  resetEmergencyStop(): void {
    this.safetyGuard.reset()
  }

  /**
   * Dual-stream Accessibility-First + Change-Gated Vision perception.
   * Runs UIA tree inspection first, hashes screen frame with FrameChangeGate to skip VLM
   * on unchanged frames, then merges UIA + Vision with IoU deduplication.
   */
  async perceiveHybrid(
    options: PerceiveHybridOptions = {}
  ): Promise<CapabilityResult<HybridPerceptionSnapshot>> {
    const totalStart = Date.now()
    const uiaOpts: InspectAccessibilityTreeOptions = {
      hwnd: options.hwnd,
      query: options.query,
      role: options.role,
      interactiveOnly: options.interactiveOnly,
      maxDepth: options.maxDepth,
      limit: options.limit,
    }

    const uiaSnapshot = await this.bridge.inspectAccessibilityTree(uiaOpts)
    if (uiaSnapshot.window) {
      this.lastWindow = uiaSnapshot.window
    }

    const privateCheck = this.safetyGuard.verifyPrivateTarget(uiaSnapshot.window ?? this.lastWindow)
    if (!privateCheck.ok) {
      const totalMs = Date.now() - totalStart
      this.emitSafeEvent('tool.blocked', {
        capability: this.name,
        actionType: 'perceive_hybrid',
        reason: privateCheck.reason,
      })
      return {
        success: false,
        error: privateCheck.reason,
        durationMs: totalMs,
      }
    }

    let frameDecision: FrameGateDecision | undefined
    let frameObserveMs = 0
    let inferMs = 0
    let vlmSkipped = false
    let visionBoxes: VisionBox[] = options.visionBoxes ? [...options.visionBoxes] : []

    if (!options.skipFrameCapture) {
      const frame = await this.bridge.captureScreen(options.captureOptions)
      frameObserveMs = frame.observeMs
      frameDecision = this.frameGate.evaluate({
        data: frame.data,
        width: frame.width,
        height: frame.height,
        mimeType: frame.mimeType,
      })

      if (!frameDecision.changed) {
        vlmSkipped = true
      } else if (options.visionBoxes === undefined && this.visionDetector) {
        const inferStart = Date.now()
        visionBoxes = await this.visionDetector({
          data: frame.data,
          mimeType: frame.mimeType,
          width: frame.width,
          height: frame.height,
          frameHash: frameDecision.frameHash,
        })
        inferMs = Date.now() - inferStart
      }
    }

    const deduped = dedupePerceptionElements(
      uiaSnapshot.nodes,
      visionBoxes,
      options.iouThreshold ?? 0.5
    )

    const observeMs = uiaSnapshot.observeMs + frameObserveMs
    const totalMs = Date.now() - totalStart

    this.recordTrace({
      actionType: 'perceive_hybrid',
      observeMs,
      transportMs: 0,
      inferMs,
      dispatchMs: 0,
      appResponseMs: 0,
      feedbackMs: 0,
      totalMs,
      shortcutBypassed: false,
      frameSkipped: vlmSkipped,
      success: true,
      bridge: this.bridge.name,
    })

    return {
      success: true,
      data: {
        tableId: uiaSnapshot.tableId,
        window: uiaSnapshot.window,
        uiaNodes: uiaSnapshot.nodes,
        visionBoxes,
        elements: deduped.elements,
        uiaCount: deduped.uiaCount,
        visionInputCount: deduped.visionInputCount,
        visionKeptCount: deduped.visionKeptCount,
        visionDroppedCount: deduped.visionDroppedCount,
        frameDecision,
        vlmSkipped,
        observeMs,
        inferMs,
      },
      durationMs: totalMs,
    }
  }

  private toBridgeAction(a: CUAExecuteAction, forceDryRun: boolean): DesktopBridgeAction {
    return {
      type: a.type,
      coordinate: a.coordinate,
      fromCoordinate: a.fromCoordinate,
      toCoordinate: a.toCoordinate,
      text: a.text,
      html: a.html,
      delta: a.delta,
      direction: a.direction,
      horizontal: a.horizontal,
      keys: a.keys,
      shortcut: a.shortcut,
      tableId: a.tableId,
      elementId: a.elementId,
      elementPath: a.elementPath,
      app: a.app,
      uiaAction: a.uiaAction,
      expectedRole: a.expectedRole,
      expectedName: a.expectedName,
      hwnd: a.hwnd,
      query: a.query,
      ms: a.ms,
      steps: a.steps ? a.steps.map(step => this.toBridgeAction(step, forceDryRun)) : undefined,
      dragSteps: a.dragSteps,
      foreground: a.foreground,
      stopOnError: a.stopOnError,
      dryRun: forceDryRun ? true : a.dryRun,
    }
  }

  private evaluateBatchStepSafety(action: CUAExecuteAction) {
    if (action.type !== 'act_batch' || !Array.isArray(action.steps)) {
      return null
    }
    for (const step of action.steps) {
      const stepSafety = this.safetyGuard.evaluate({
        type: step.type,
        coordinate: step.coordinate ?? step.toCoordinate,
        text: step.text,
        keys: step.keys,
        shortcut: step.shortcut,
        intentText: step.intentText ?? action.intentText,
        targetRole: step.targetRole ?? step.expectedRole,
        targetName: step.targetName ?? step.expectedName,
        isPasswordField: step.isPasswordField,
        confirmed: step.confirmed ?? action.confirmed,
        liveWindow: this.lastWindow,
      })
      if (!stepSafety.allowed) {
        return { step, stepSafety }
      }
    }
    return null
  }

  /**
   * Backward-compatible low-level execution entry point (`IComputerCapability.execute`).
   * Routes through ComputerSafetyGuard -> IDesktopBridge -> 6-clock telemetry.
   */
  async execute(action: CUAExecuteAction): Promise<CapabilityResult<void>> {
    const start = Date.now()
    const safety = this.safetyGuard.evaluate({
      type: action.type,
      coordinate: action.coordinate,
      text: action.text,
      keys: action.keys,
      shortcut: action.shortcut,
      intentText: action.intentText,
      targetRole: action.targetRole ?? action.expectedRole,
      targetName: action.targetName ?? action.expectedName,
      isPasswordField: action.isPasswordField,
      confirmed: action.confirmed,
      liveWindow: this.lastWindow,
    })

    if (!safety.allowed) {
      const durationMs = Date.now() - start
      this.emitSafeEvent('tool.blocked', {
        capability: this.name,
        actionType: action.type,
        reason: safety.reason,
        riskCategory: safety.riskCategory,
        requiresConfirmation: safety.requiresConfirmation,
      })
      this.recordTrace({
        actionType: action.type,
        intent: action.intentText,
        observeMs: 0,
        transportMs: 0,
        inferMs: 0,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs: durationMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      })
      return {
        success: false,
        error: safety.reason ?? 'Action blocked by ComputerSafetyGuard',
        durationMs,
      }
    }

    const batchViolation = this.evaluateBatchStepSafety(action)
    if (batchViolation) {
      const durationMs = Date.now() - start
      this.emitSafeEvent('tool.blocked', {
        capability: this.name,
        actionType: batchViolation.step.type,
        reason: batchViolation.stepSafety.reason,
        riskCategory: batchViolation.stepSafety.riskCategory,
        requiresConfirmation: batchViolation.stepSafety.requiresConfirmation,
      })
      return {
        success: false,
        error: batchViolation.stepSafety.reason ?? `Batch step "${batchViolation.step.type}" blocked by ComputerSafetyGuard`,
        durationMs,
      }
    }

    const forceDryRun = this.safetyGuard.getControlMode() === 'dry-run'
    const bridgeAction = this.toBridgeAction(action, forceDryRun)

    const transportStart = Date.now()
    const bridgeResult = await this.bridge.executeAction(bridgeAction)
    const feedbackStart = Date.now()
    const totalMs = Math.max(0, Date.now() - start)
    const transportMs = Math.max(0, feedbackStart - transportStart - bridgeResult.dispatchMs - bridgeResult.appResponseMs)
    const feedbackMs = Math.max(0, Date.now() - feedbackStart)

    this.recordTrace({
      actionType: action.type,
      intent: action.intentText,
      observeMs: 0,
      transportMs,
      inferMs: 0,
      dispatchMs: bridgeResult.dispatchMs,
      appResponseMs: bridgeResult.appResponseMs,
      feedbackMs,
      totalMs,
      shortcutBypassed: false,
      success: bridgeResult.success,
      bridge: this.bridge.name,
    })

    if (!bridgeResult.success) {
      this.emitSafeEvent('tool.failed', {
        capability: this.name,
        actionType: action.type,
        error: bridgeResult.error,
      })
      return {
        success: false,
        error: bridgeResult.error ?? 'Desktop bridge execution failed',
        durationMs: totalMs,
      }
    }

    this.emitSafeEvent('tool.completed', {
      capability: this.name,
      actionType: action.type,
      dryRun: bridgeResult.dryRun,
      dispatchedTool: bridgeResult.dispatchedTool,
    })

    return { success: true, durationMs: totalMs }
  }

  /**
   * High-level intent runner:
   * 1) Runs ComputerSafetyGuard (emergency stop / user interrupt / high-risk intent confirmation).
   * 2) Tries Freefall 1ms instant shortcut bypass (0 planner calls) with browser guard.
   * 3) Falls back to optional hybrid perception + planner when not matched by an instant shortcut.
   * 4) Dispatches through IDesktopBridge and records 6-clock telemetry.
   */
  async executeIntent(
    intentText: string,
    ctx: ExecuteIntentContext = {}
  ): Promise<CapabilityResult<ExecuteIntentResult>> {
    const totalStart = Date.now()
    const resolvedCtx: ExecuteIntentContext = {
      ...ctx,
      activeAppName: ctx.activeAppName ?? this.lastWindow?.processName,
      isBrowser: ctx.isBrowser ?? this.lastWindow?.isBrowser,
    }

    // Gate 1: check emergency stop / user interrupt / guide mode / private binding / high-risk intent
    const intentSafety = this.safetyGuard.evaluate({
      type: 'intent',
      intentText,
      targetRole: resolvedCtx.targetRole,
      targetName: resolvedCtx.targetName,
      isPasswordField: resolvedCtx.isPasswordField,
      confirmed: resolvedCtx.confirmed,
      liveWindow: this.lastWindow,
    })

    if (!intentSafety.allowed) {
      const totalMs = Date.now() - totalStart
      const clockTrace: CuaClockTrace = {
        actionType: 'intent',
        intent: intentText,
        observeMs: 0,
        transportMs: 0,
        inferMs: 0,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      }
      this.recordTrace(clockTrace)
      return {
        success: false,
        error: intentSafety.reason ?? 'Intent blocked by safety guard',
        data: {
          intentText,
          shortcutBypassed: false,
          plannerCalls: 0,
          requiresConfirmation: intentSafety.requiresConfirmation,
          riskCategory: intentSafety.riskCategory,
          blockedByEmergencyStop: intentSafety.blockedByEmergencyStop,
          blockedByUserInterrupt: intentSafety.blockedByUserInterrupt,
          blockedByGuideMode: intentSafety.blockedByGuideMode,
          blockedByPrivateBinding: intentSafety.blockedByPrivateBinding,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    const forceDryRun = this.safetyGuard.getControlMode() === 'dry-run'

    // Path A: Freefall 1ms Instant Shortcut Bypass (0 planner calls)
    const shortcut = tryInstantShortcut(intentText, resolvedCtx)
    if (shortcut) {
      const mappedAction: CUAExecuteAction =
        shortcut.action.type === 'scroll'
          ? {
              type: 'scroll',
              direction: shortcut.action.direction,
              delta: shortcut.action.delta,
              intentText,
              confirmed: resolvedCtx.confirmed,
              dryRun: resolvedCtx.dryRun,
            }
          : {
              type: 'key',
              keys: shortcut.action.keys,
              shortcut: shortcut.action.shortcut,
              intentText,
              confirmed: resolvedCtx.confirmed,
              dryRun: resolvedCtx.dryRun,
            }

      const actionSafety = this.safetyGuard.evaluate({
        type: mappedAction.type,
        keys: mappedAction.keys,
        shortcut: mappedAction.shortcut,
        intentText,
        confirmed: resolvedCtx.confirmed,
        liveWindow: this.lastWindow,
      })

      if (!actionSafety.allowed) {
        const totalMs = Date.now() - totalStart
        const clockTrace: CuaClockTrace = {
          actionType: mappedAction.type,
          intent: intentText,
          observeMs: 0,
          transportMs: 0,
          inferMs: 0,
          dispatchMs: 0,
          appResponseMs: 0,
          feedbackMs: 0,
          totalMs,
          shortcutBypassed: true,
          success: false,
          bridge: this.bridge.name,
        }
        this.recordTrace(clockTrace)
        return {
          success: false,
          error: actionSafety.reason ?? 'Shortcut blocked by safety guard',
          data: {
            intentText,
            shortcutBypassed: true,
            plannerCalls: 0,
            shortcut,
            action: mappedAction,
            requiresConfirmation: actionSafety.requiresConfirmation,
            riskCategory: actionSafety.riskCategory,
            blockedByEmergencyStop: actionSafety.blockedByEmergencyStop,
            blockedByUserInterrupt: actionSafety.blockedByUserInterrupt,
            clockTrace,
          },
          durationMs: totalMs,
        }
      }

      const bridgeResult = await this.bridge.executeAction({
        type: mappedAction.type,
        direction: mappedAction.direction,
        delta: mappedAction.delta,
        keys: mappedAction.keys,
        shortcut: mappedAction.shortcut,
        dryRun: forceDryRun ? true : mappedAction.dryRun,
      })
      const totalMs = Date.now() - totalStart
      const clockTrace: CuaClockTrace = {
        actionType: mappedAction.type,
        intent: intentText,
        observeMs: 0,
        transportMs: 0,
        inferMs: 0,
        dispatchMs: bridgeResult.dispatchMs,
        appResponseMs: bridgeResult.appResponseMs,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: true,
        success: bridgeResult.success,
        bridge: this.bridge.name,
      }
      this.recordTrace(clockTrace)

      return {
        success: bridgeResult.success,
        error: bridgeResult.error,
        data: {
          intentText,
          shortcutBypassed: true,
          plannerCalls: 0,
          shortcut,
          action: mappedAction,
          bridgeResult,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    // Path B: Planner Fallback (optional hybrid perception + planner hook)
    let observeMs = 0
    let perception: HybridPerceptionSnapshot | undefined
    if (resolvedCtx.perceiveBeforePlan) {
      const perceived = await this.perceiveHybrid()
      if (perceived.success && perceived.data) {
        perception = perceived.data
        observeMs = perceived.data.observeMs
      } else if (this.safetyGuard.getPrivateTarget()) {
        const totalMs = Date.now() - totalStart
        const clockTrace: CuaClockTrace = {
          actionType: 'intent',
          intent: intentText,
          observeMs,
          transportMs: 0,
          inferMs: 0,
          dispatchMs: 0,
          appResponseMs: 0,
          feedbackMs: 0,
          totalMs,
          shortcutBypassed: false,
          success: false,
          bridge: this.bridge.name,
        }
        this.recordTrace(clockTrace)
        return {
          success: false,
          error: perceived.error ?? 'Private mode fail-closed during pre-plan perception',
          data: {
            intentText,
            shortcutBypassed: false,
            plannerCalls: 0,
            blockedByPrivateBinding: true,
            clockTrace,
          },
          durationMs: totalMs,
        }
      }
    }

    if (!this.planner) {
      const totalMs = Date.now() - totalStart
      const clockTrace: CuaClockTrace = {
        actionType: 'intent',
        intent: intentText,
        observeMs,
        transportMs: 0,
        inferMs: 0,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      }
      this.recordTrace(clockTrace)
      return {
        success: false,
        error: `Intent "${intentText}" did not match an instant shortcut and no planner is configured`,
        data: {
          intentText,
          shortcutBypassed: false,
          plannerCalls: 0,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    const inferStart = Date.now()
    const plannedAction = await this.planner({
      intentText,
      context: resolvedCtx,
      perception,
    })
    const inferMs = Date.now() - inferStart

    if (!plannedAction) {
      const totalMs = Date.now() - totalStart
      const clockTrace: CuaClockTrace = {
        actionType: 'intent',
        intent: intentText,
        observeMs,
        transportMs: 0,
        inferMs,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      }
      this.recordTrace(clockTrace)
      return {
        success: false,
        error: `Planner returned no executable action for intent "${intentText}"`,
        data: {
          intentText,
          shortcutBypassed: false,
          plannerCalls: 1,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    const actionWithMeta: CUAExecuteAction = {
      ...plannedAction,
      intentText: plannedAction.intentText ?? intentText,
      confirmed: plannedAction.confirmed ?? resolvedCtx.confirmed,
      dryRun: forceDryRun ? true : (plannedAction.dryRun ?? resolvedCtx.dryRun),
    }

    const plannedSafety = this.safetyGuard.evaluate({
      type: actionWithMeta.type,
      coordinate: actionWithMeta.coordinate,
      text: actionWithMeta.text,
      keys: actionWithMeta.keys,
      shortcut: actionWithMeta.shortcut,
      intentText: actionWithMeta.intentText,
      targetRole: actionWithMeta.targetRole ?? actionWithMeta.expectedRole,
      targetName: actionWithMeta.targetName ?? actionWithMeta.expectedName,
      isPasswordField: actionWithMeta.isPasswordField,
      confirmed: actionWithMeta.confirmed,
      liveWindow: this.lastWindow,
    })

    const plannedBatchViolation = this.evaluateBatchStepSafety(actionWithMeta)
    const effectiveSafety = plannedBatchViolation ? plannedBatchViolation.stepSafety : plannedSafety

    if (!effectiveSafety.allowed) {
      const totalMs = Date.now() - totalStart
      const clockTrace: CuaClockTrace = {
        actionType: actionWithMeta.type,
        intent: intentText,
        observeMs,
        transportMs: 0,
        inferMs,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      }
      this.recordTrace(clockTrace)
      return {
        success: false,
        error: effectiveSafety.reason ?? 'Planned action blocked by safety guard',
        data: {
          intentText,
          shortcutBypassed: false,
          plannerCalls: 1,
          action: actionWithMeta,
          requiresConfirmation: effectiveSafety.requiresConfirmation,
          riskCategory: effectiveSafety.riskCategory,
          blockedByEmergencyStop: effectiveSafety.blockedByEmergencyStop,
          blockedByUserInterrupt: effectiveSafety.blockedByUserInterrupt,
          blockedByGuideMode: effectiveSafety.blockedByGuideMode,
          blockedByPrivateBinding: effectiveSafety.blockedByPrivateBinding,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    const bridgeResult = await this.bridge.executeAction(this.toBridgeAction(actionWithMeta, forceDryRun))
    const totalMs = Date.now() - totalStart
    const clockTrace: CuaClockTrace = {
      actionType: actionWithMeta.type,
      intent: intentText,
      observeMs,
      transportMs: 0,
      inferMs,
      dispatchMs: bridgeResult.dispatchMs,
      appResponseMs: bridgeResult.appResponseMs,
      feedbackMs: 0,
      totalMs,
      shortcutBypassed: false,
      success: bridgeResult.success,
      bridge: this.bridge.name,
    }
    this.recordTrace(clockTrace)

    return {
      success: bridgeResult.success,
      error: bridgeResult.error,
      data: {
        intentText,
        shortcutBypassed: false,
        plannerCalls: 1,
        action: actionWithMeta,
        bridgeResult,
        clockTrace,
      },
      durationMs: totalMs,
    }
  }

  /**
   * Returns aggregated 6-clock telemetry summary across all recorded operations in this instance.
   */
  getTelemetrySummary(): CuaTelemetrySummary {
    const telemetryPath = this.scaleDir ? getCuaClockTelemetryPath(this.scaleDir) : undefined
    return summarizeCuaClockTraces(this.clockTraces, telemetryPath)
  }

  private recordTrace(trace: CuaClockTrace): void {
    this.clockTraces.push(trace)
    if (this.scaleDir) {
      recordCuaClockTrace(this.scaleDir, trace)
    }
  }

  private emitSafeEvent(
    type: 'tool.completed' | 'tool.failed' | 'tool.blocked',
    payload: Record<string, unknown>
  ): void {
    try {
      this.eventBus.emit(type, payload, {
        actor: { kind: 'system', component: 'CUACapability' },
      })
    } catch {
      // Telemetry/event emission must never break execution
    }
  }
}

// ============================================================================
// PlaywrightComputerCapability (Upgraded with Safety Gate + Browser Shortcuts)
// ============================================================================

export interface PlaywrightComputerCapabilityOptions {
  safetyGuard?: ComputerSafetyGuard
  frameGate?: FrameChangeGate
  scaleDir?: string
  bridge?: IDesktopBridge
}

export class PlaywrightComputerCapability implements IComputerCapability {
  readonly name = 'playwright-computer'
  readonly category = 'computer' as const
  private readonly eventBus?: IEventBus
  private readonly safetyGuard: ComputerSafetyGuard
  private readonly frameGate: FrameChangeGate
  private readonly bridge: IDesktopBridge
  private readonly scaleDir?: string
  private readonly clockTraces: CuaClockTrace[] = []

  constructor(
    eventBus?: IEventBus,
    config?: CapabilityConfig['computer'],
    options: PlaywrightComputerCapabilityOptions = {}
  ) {
    this.eventBus = eventBus
    this.safetyGuard = options.safetyGuard ?? new ComputerSafetyGuard({
      safetyMode: config?.safetyMode ?? 'strict',
    })
    this.frameGate = options.frameGate ?? new FrameChangeGate()
    this.bridge = options.bridge ?? new FreefallMcpBridge({ enableLive: false, mode: 'dry-run' })
    this.scaleDir = options.scaleDir
  }

  isAvailable(): boolean {
    return true
  }

  async initialize(): Promise<boolean> {
    const probe = await this.bridge.probe()
    return probe.available
  }

  async shutdown(): Promise<void> {
    if (this.bridge.close) {
      await this.bridge.close()
    }
  }

  recordEscapeKey(nowMs?: number): EscapeKeyResult {
    return this.safetyGuard.recordEscapeKey(nowMs)
  }

  resetEmergencyStop(): void {
    this.safetyGuard.reset()
  }

  async execute(action: CUAExecuteAction): Promise<CapabilityResult<void>> {
    const start = Date.now()
    const safety = this.safetyGuard.evaluate({
      type: action.type,
      coordinate: action.coordinate,
      text: action.text,
      keys: action.keys,
      shortcut: action.shortcut,
      intentText: action.intentText,
      targetRole: action.targetRole,
      targetName: action.targetName,
      isPasswordField: action.isPasswordField,
      confirmed: action.confirmed,
    })

    if (!safety.allowed) {
      return {
        success: false,
        error: safety.reason ?? 'Playwright computer action blocked by safety guard',
        durationMs: Date.now() - start,
      }
    }

    const bridgeResult = await this.bridge.executeAction({
      type: action.type,
      coordinate: action.coordinate,
      text: action.text,
      delta: action.delta,
      direction: action.direction,
      keys: action.keys,
      shortcut: action.shortcut,
      dryRun: action.dryRun,
    })
    const totalMs = Date.now() - start

    const trace: CuaClockTrace = {
      actionType: action.type,
      intent: action.intentText,
      observeMs: 0,
      transportMs: 0,
      inferMs: 0,
      dispatchMs: bridgeResult.dispatchMs,
      appResponseMs: bridgeResult.appResponseMs,
      feedbackMs: 0,
      totalMs,
      shortcutBypassed: false,
      success: bridgeResult.success,
      bridge: this.bridge.name,
    }
    this.clockTraces.push(trace)
    if (this.scaleDir) {
      recordCuaClockTrace(this.scaleDir, trace)
    }

    if (this.eventBus) {
      try {
        this.eventBus.emit(bridgeResult.success ? 'tool.completed' : 'tool.failed', {
          capability: this.name,
          actionType: action.type,
          dryRun: bridgeResult.dryRun,
        })
      } catch {
        // Ignore non-critical bus errors
      }
    }

    return {
      success: bridgeResult.success,
      error: bridgeResult.error,
      durationMs: totalMs,
    }
  }

  async executeIntent(
    intentText: string,
    ctx: ExecuteIntentContext = {}
  ): Promise<CapabilityResult<ExecuteIntentResult>> {
    const start = Date.now()
    const browserCtx: ExecuteIntentContext = {
      ...ctx,
      activeAppName: ctx.activeAppName ?? 'playwright-chromium',
      isBrowser: ctx.isBrowser ?? true,
    }

    const safety = this.safetyGuard.evaluate({
      type: 'intent',
      intentText,
      targetRole: browserCtx.targetRole,
      targetName: browserCtx.targetName,
      isPasswordField: browserCtx.isPasswordField,
      confirmed: browserCtx.confirmed,
    })

    if (!safety.allowed) {
      const totalMs = Date.now() - start
      const clockTrace: CuaClockTrace = {
        actionType: 'intent',
        intent: intentText,
        observeMs: 0,
        transportMs: 0,
        inferMs: 0,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      }
      this.clockTraces.push(traceWithDefaults(clockTrace))
      return {
        success: false,
        error: safety.reason ?? 'Blocked by safety guard',
        data: {
          intentText,
          shortcutBypassed: false,
          plannerCalls: 0,
          requiresConfirmation: safety.requiresConfirmation,
          riskCategory: safety.riskCategory,
          blockedByEmergencyStop: safety.blockedByEmergencyStop,
          blockedByUserInterrupt: safety.blockedByUserInterrupt,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    const shortcut = tryInstantShortcut(intentText, browserCtx)
    if (!shortcut) {
      const totalMs = Date.now() - start
      const clockTrace: CuaClockTrace = {
        actionType: 'intent',
        intent: intentText,
        observeMs: 0,
        transportMs: 0,
        inferMs: 0,
        dispatchMs: 0,
        appResponseMs: 0,
        feedbackMs: 0,
        totalMs,
        shortcutBypassed: false,
        success: false,
        bridge: this.bridge.name,
      }
      this.clockTraces.push(clockTrace)
      return {
        success: false,
        error: `No browser instant shortcut matched for "${intentText}"`,
        data: {
          intentText,
          shortcutBypassed: false,
          plannerCalls: 0,
          clockTrace,
        },
        durationMs: totalMs,
      }
    }

    const mappedAction: CUAExecuteAction =
      shortcut.action.type === 'scroll'
        ? { type: 'scroll', direction: shortcut.action.direction, delta: shortcut.action.delta, intentText }
        : { type: 'key', keys: shortcut.action.keys, shortcut: shortcut.action.shortcut, intentText }

    const bridgeResult = await this.bridge.executeAction({
      type: mappedAction.type,
      direction: mappedAction.direction,
      delta: mappedAction.delta,
      keys: mappedAction.keys,
      shortcut: mappedAction.shortcut,
      dryRun: browserCtx.dryRun,
    })
    const totalMs = Date.now() - start
    const clockTrace: CuaClockTrace = {
      actionType: mappedAction.type,
      intent: intentText,
      observeMs: 0,
      transportMs: 0,
      inferMs: 0,
      dispatchMs: bridgeResult.dispatchMs,
      appResponseMs: bridgeResult.appResponseMs,
      feedbackMs: 0,
      totalMs,
      shortcutBypassed: true,
      success: bridgeResult.success,
      bridge: this.bridge.name,
    }
    this.clockTraces.push(clockTrace)
    if (this.scaleDir) {
      recordCuaClockTrace(this.scaleDir, clockTrace)
    }

    return {
      success: bridgeResult.success,
      error: bridgeResult.error,
      data: {
        intentText,
        shortcutBypassed: true,
        plannerCalls: 0,
        shortcut,
        action: mappedAction,
        bridgeResult,
        clockTrace,
      },
      durationMs: totalMs,
    }
  }

  getTelemetrySummary(): CuaTelemetrySummary {
    const telemetryPath = this.scaleDir ? getCuaClockTelemetryPath(this.scaleDir) : undefined
    return summarizeCuaClockTraces(this.clockTraces, telemetryPath)
  }

  getFrameGate(): FrameChangeGate {
    return this.frameGate
  }
}

function traceWithDefaults(trace: CuaClockTrace): CuaClockTrace {
  return { ...trace }
}
