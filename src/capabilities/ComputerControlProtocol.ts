// SCALE Engine — Hybrid Computer Control Protocol (P2)
// Combines Freefall 1ms instant shortcuts, SHA-256 change-gated frame stream,
// OSWorld dual-stream UIA + Vision deduplication, strict safety & emergency stop latch,
// and 6-clock local JSONL telemetry.

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// ============================================================================
// 1. Freefall-Style 1ms Instant Shortcuts (0 Planner Calls)
// ============================================================================

export type InstantShortcutPlatform = 'win32' | 'darwin' | 'linux'

export interface InstantShortcutContext {
  activeAppName?: string
  isBrowser?: boolean
  platform?: InstantShortcutPlatform
}

export type InstantShortcutIntent =
  | 'scroll_up'
  | 'scroll_down'
  | 'find'
  | 'back'
  | 'forward'
  | 'reload'
  | 'new_tab'
  | 'next_tab'
  | 'prev_tab'
  | 'undo'

export interface InstantShortcutScrollAction {
  type: 'scroll'
  direction: 'up' | 'down'
  delta: number
}

export interface InstantShortcutKeyAction {
  type: 'key'
  keys: string[]
  shortcut: string
}

export type InstantShortcutAction = InstantShortcutScrollAction | InstantShortcutKeyAction

export interface InstantShortcutMatch {
  matched: true
  intent: InstantShortcutIntent
  action: InstantShortcutAction
  requiresBrowser: boolean
  plannerCalls: 0
  estimatedLatencyMs: number
}

const KNOWN_BROWSER_PATTERNS: readonly RegExp[] = [
  /\bchrome\b/i,
  /\bchromium\b/i,
  /\bmsedge\b/i,
  /\bedge\b/i,
  /\bfirefox\b/i,
  /\bsafari\b/i,
  /\barc\b/i,
  /\bbrave\b/i,
  /\bopera\b/i,
  /\bvivaldi\b/i,
  /\bzen\b/i,
  /\bbrowser\b/i,
  /\bplaywright\b/i,
]

export function isBrowserActive(context: InstantShortcutContext): boolean {
  if (typeof context.isBrowser === 'boolean') {
    return context.isBrowser
  }
  const app = context.activeAppName?.trim()
  if (!app) {
    return false
  }
  return KNOWN_BROWSER_PATTERNS.some((pattern) => pattern.test(app))
}

function resolvePlatform(platform?: InstantShortcutPlatform): InstantShortcutPlatform {
  if (platform) return platform
  if (process.platform === 'darwin') return 'darwin'
  if (process.platform === 'linux') return 'linux'
  return 'win32'
}

function primaryModifier(platform: InstantShortcutPlatform): 'cmd' | 'ctrl' {
  return platform === 'darwin' ? 'cmd' : 'ctrl'
}

function normalizeIntentInput(intentText: string): string {
  return intentText
    .trim()
    .replace(/[.!?。！？]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseScrollAmount(rawCount: string | undefined, isSlight: boolean): number {
  if (rawCount) {
    const parsed = Number.parseInt(rawCount, 10)
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(parsed, 50)
    }
  }
  return isSlight ? 1 : 3
}

/**
 * Freefall-style ~1ms local command bypass.
 * Matches deterministic single-step navigation/scroll/undo commands with 0 planner calls.
 * Enforces a strict browser-only guard for find/back/forward/reload/new-tab/next-tab/prev-tab.
 */
export function tryInstantShortcut(
  intentText: string,
  context: InstantShortcutContext = {}
): InstantShortcutMatch | null {
  const normalized = normalizeIntentInput(intentText)
  if (!normalized) return null

  const platform = resolvePlatform(context.platform)
  const mod = primaryModifier(platform)
  const inBrowser = isBrowserActive(context)

  // Scroll up (app-agnostic)
  const scrollUpMatch = normalized.match(
    /^(?:scroll\s+up|page\s+up|向上滚动|往上滚)(?:\s+(\d+))?(?:\s+(a\s+bit|slightly|a\s+little|lines?))?$/i
  )
  if (scrollUpMatch) {
    const isSlight = Boolean(scrollUpMatch[2] && !/^lines?$/i.test(scrollUpMatch[2]))
    const delta = parseScrollAmount(scrollUpMatch[1], isSlight)
    return {
      matched: true,
      intent: 'scroll_up',
      action: { type: 'scroll', direction: 'up', delta },
      requiresBrowser: false,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  // Scroll down (app-agnostic)
  const scrollDownMatch = normalized.match(
    /^(?:scroll\s+down|page\s+down|向下滚动|往下滚)(?:\s+(\d+))?(?:\s+(a\s+bit|slightly|a\s+little|lines?))?$/i
  )
  if (scrollDownMatch) {
    const isSlight = Boolean(scrollDownMatch[2] && !/^lines?$/i.test(scrollDownMatch[2]))
    const delta = -parseScrollAmount(scrollDownMatch[1], isSlight)
    return {
      matched: true,
      intent: 'scroll_down',
      action: { type: 'scroll', direction: 'down', delta },
      requiresBrowser: false,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  // Undo (app-agnostic)
  if (/^(?:undo|撤销)$/i.test(normalized)) {
    const keys = [mod, 'z']
    return {
      matched: true,
      intent: 'undo',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: false,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  // Browser-only commands: return null immediately if active app is NOT a browser
  if (/^(?:find|find\s+in\s+page|search\s+in\s+page|查找|页面搜索)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = [mod, 'f']
    return {
      matched: true,
      intent: 'find',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  if (/^(?:back|go\s+back|navigate\s+back|后退|返回上一页)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = platform === 'darwin' ? ['cmd', '['] : ['alt', 'left']
    return {
      matched: true,
      intent: 'back',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  if (/^(?:forward|go\s+forward|navigate\s+forward|前进|下一页)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = platform === 'darwin' ? ['cmd', ']'] : ['alt', 'right']
    return {
      matched: true,
      intent: 'forward',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  if (/^(?:reload|refresh|reload\s+page|refresh\s+page|刷新|刷新页面)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = [mod, 'r']
    return {
      matched: true,
      intent: 'reload',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  if (/^(?:new\s+tab|open\s+new\s+tab|新建标签页|新标签页)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = [mod, 't']
    return {
      matched: true,
      intent: 'new_tab',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  if (/^(?:next\s+tab|下一个标签页)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = ['ctrl', 'tab']
    return {
      matched: true,
      intent: 'next_tab',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  if (/^(?:prev\s+tab|previous\s+tab|上一个标签页)$/i.test(normalized)) {
    if (!inBrowser) return null
    const keys = ['ctrl', 'shift', 'tab']
    return {
      matched: true,
      intent: 'prev_tab',
      action: { type: 'key', keys, shortcut: keys.join('+') },
      requiresBrowser: true,
      plannerCalls: 0,
      estimatedLatencyMs: 1,
    }
  }

  return null
}

// ============================================================================
// 2. FrameChangeGate (SHA-256 Change-Gated Frame Stream — 0 Vision Tokens on Idle)
// ============================================================================

export type FrameInput =
  | Buffer
  | Uint8Array
  | string
  | {
      data: Buffer | Uint8Array | string
      width?: number
      height?: number
      mimeType?: string
    }

export interface FrameGateDecision {
  changed: boolean
  skippedFrames: number
  frameHash: string
  totalFrames: number
  visionTokensSaved: boolean
}

export interface FrameGateStats {
  totalFrames: number
  passedFrames: number
  skippedFrames: number
  lastHash: string | null
}

function normalizeFramePayload(frame: FrameInput): Buffer {
  if (typeof frame === 'string') {
    const trimmed = frame.trim()
    const base64Body = trimmed.replace(/^data:[^;]+;base64,/i, '')
    return Buffer.from(base64Body, 'utf-8')
  }
  if (Buffer.isBuffer(frame)) {
    return frame
  }
  if (frame instanceof Uint8Array) {
    return Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength)
  }
  const inner = normalizeFramePayload(frame.data)
  const header = `${frame.width ?? 0}x${frame.height ?? 0}|${frame.mimeType ?? ''}|`
  return Buffer.concat([Buffer.from(header, 'utf-8'), inner])
}

export class FrameChangeGate {
  private lastHash: string | null = null
  private skippedFrames = 0
  private passedFrames = 0
  private totalFrames = 0

  /**
   * Hashes a normalized frame buffer/signature using SHA-256.
   * When unchanged from the previous frame, returns `changed: false` so callers skip VLM upload.
   */
  evaluate(frame: FrameInput): FrameGateDecision {
    const normalized = normalizeFramePayload(frame)
    const frameHash = createHash('sha256').update(normalized).digest('hex')
    this.totalFrames += 1

    if (this.lastHash !== null && this.lastHash === frameHash) {
      this.skippedFrames += 1
      return {
        changed: false,
        skippedFrames: this.skippedFrames,
        frameHash,
        totalFrames: this.totalFrames,
        visionTokensSaved: true,
      }
    }

    this.lastHash = frameHash
    this.passedFrames += 1
    return {
      changed: true,
      skippedFrames: this.skippedFrames,
      frameHash,
      totalFrames: this.totalFrames,
      visionTokensSaved: false,
    }
  }

  reset(): void {
    this.lastHash = null
    this.skippedFrames = 0
    this.passedFrames = 0
    this.totalFrames = 0
  }

  getStats(): FrameGateStats {
    return {
      totalFrames: this.totalFrames,
      passedFrames: this.passedFrames,
      skippedFrames: this.skippedFrames,
      lastHash: this.lastHash,
    }
  }
}

// ============================================================================
// 3. OSWorld Hybrid Dual-Stream Perception Deduplication (UIA First + Vision Fallback)
// ============================================================================

export interface BoundingBox {
  x: number
  y: number
  width: number
  height: number
}

export interface UIANode {
  id: string | number
  role: string
  name: string
  automationId?: string
  value?: string
  isPassword?: boolean
  interactive?: boolean
  bounds: BoundingBox
}

export interface VisionBox {
  id?: string
  label: string
  role?: string
  confidence?: number
  bounds: BoundingBox
}

export interface HybridPerceptionElement {
  id: string
  source: 'uia' | 'vision'
  role: string
  name: string
  bounds: BoundingBox
  center: [number, number]
  confidence: number
  uiaNodeId?: string | number
  automationId?: string
  isPassword?: boolean
  interactive: boolean
}

export interface PerceptionDedupeResult {
  elements: HybridPerceptionElement[]
  uiaCount: number
  visionInputCount: number
  visionKeptCount: number
  visionDroppedCount: number
}

export function computeIoU(a: BoundingBox, b: BoundingBox): number {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) {
    return 0
  }
  const interLeft = Math.max(a.x, b.x)
  const interTop = Math.max(a.y, b.y)
  const interRight = Math.min(a.x + a.width, b.x + b.width)
  const interBottom = Math.min(a.y + a.height, b.y + b.height)

  const interWidth = Math.max(0, interRight - interLeft)
  const interHeight = Math.max(0, interBottom - interTop)
  const interArea = interWidth * interHeight
  if (interArea <= 0) return 0

  const areaA = a.width * a.height
  const areaB = b.width * b.height
  const unionArea = areaA + areaB - interArea
  if (unionArea <= 0) return 0

  return interArea / unionArea
}

function boxCenter(bounds: BoundingBox): [number, number] {
  return [
    Math.round(bounds.x + bounds.width / 2),
    Math.round(bounds.y + bounds.height / 2),
  ]
}

const PASSWORD_FIELD_HINT_RE = /\b(password|passcode|pin|secret|credential)\b|密码|口令/i

/**
 * OSWorld 2025-2026 hybrid dual-stream deduplication:
 * Preserves exact UIA / Accessibility Tree elements first, then keeps only visual
 * bounding boxes whose IoU with every UIA node is strictly below `iouThreshold`.
 */
export function dedupePerceptionElements(
  uiaNodes: readonly UIANode[],
  visionBoxes: readonly VisionBox[],
  iouThreshold = 0.5
): PerceptionDedupeResult {
  const elements: HybridPerceptionElement[] = []

  for (let i = 0; i < uiaNodes.length; i += 1) {
    const node = uiaNodes[i]
    const isPassword = Boolean(
      node.isPassword ||
      PASSWORD_FIELD_HINT_RE.test(node.role) ||
      PASSWORD_FIELD_HINT_RE.test(node.name)
    )
    elements.push({
      id: `uia:${String(node.id)}`,
      source: 'uia',
      role: node.role,
      name: node.name,
      bounds: { ...node.bounds },
      center: boxCenter(node.bounds),
      confidence: 1,
      uiaNodeId: node.id,
      automationId: node.automationId,
      isPassword,
      interactive: node.interactive ?? true,
    })
  }

  let visionKeptCount = 0
  let visionDroppedCount = 0

  for (let i = 0; i < visionBoxes.length; i += 1) {
    const vbox = visionBoxes[i]
    const overlapsUia = uiaNodes.some(
      (uiaNode) => computeIoU(uiaNode.bounds, vbox.bounds) >= iouThreshold
    )

    if (overlapsUia) {
      visionDroppedCount += 1
      continue
    }

    visionKeptCount += 1
    elements.push({
      id: vbox.id ? `vision:${vbox.id}` : `vision:${i + 1}`,
      source: 'vision',
      role: vbox.role ?? 'visual_element',
      name: vbox.label,
      bounds: { ...vbox.bounds },
      center: boxCenter(vbox.bounds),
      confidence: vbox.confidence ?? 0.8,
      isPassword: PASSWORD_FIELD_HINT_RE.test(vbox.label),
      interactive: true,
    })
  }

  return {
    elements,
    uiaCount: uiaNodes.length,
    visionInputCount: visionBoxes.length,
    visionKeptCount,
    visionDroppedCount,
  }
}

// ============================================================================
// 4. ComputerSafetyGuard + EmergencyStopLatch (Double-Esc & User Interrupt)
// ============================================================================

export interface EmergencyStopState {
  halted: boolean
  paused: boolean
  haltReason: string | null
  pauseReason: string | null
  haltedAtMs: number | null
  pausedAtMs: number | null
  lastEscAtMs: number | null
}

export interface EscapeKeyResult {
  triggered: boolean
  halted: boolean
  elapsedMs: number | null
}

export class EmergencyStopLatch {
  private readonly doubleEscWindowMs: number
  private halted = false
  private paused = false
  private haltReason: string | null = null
  private pauseReason: string | null = null
  private haltedAtMs: number | null = null
  private pausedAtMs: number | null = null
  private lastEscAtMs: number | null = null

  constructor(options: { doubleEscWindowMs?: number } = {}) {
    this.doubleEscWindowMs = options.doubleEscWindowMs ?? 1000
  }

  /**
   * Records an Escape key press. Two Escape presses within `doubleEscWindowMs` (default 1000ms)
   * trigger a full automation halt until `reset()` is explicitly called.
   */
  recordEscapeKey(nowMs: number = Date.now()): EscapeKeyResult {
    if (this.lastEscAtMs !== null) {
      const elapsedMs = nowMs - this.lastEscAtMs
      if (elapsedMs >= 0 && elapsedMs <= this.doubleEscWindowMs) {
        this.halted = true
        this.haltReason = `Emergency stop triggered: double-Esc pressed within ${this.doubleEscWindowMs}ms`
        this.haltedAtMs = nowMs
        this.lastEscAtMs = null
        return { triggered: true, halted: true, elapsedMs }
      }
    }

    this.lastEscAtMs = nowMs
    return { triggered: false, halted: this.halted, elapsedMs: null }
  }

  /**
   * Pauses automation immediately when human mouse or keyboard activity is detected.
   */
  triggerUserInterrupt(
    reason = 'Automation paused: human mouse/keyboard activity detected',
    nowMs: number = Date.now()
  ): void {
    this.paused = true
    this.pauseReason = reason
    this.pausedAtMs = nowMs
  }

  resumeFromPause(): boolean {
    if (this.halted) return false
    this.paused = false
    this.pauseReason = null
    this.pausedAtMs = null
    return true
  }

  isHalted(): boolean {
    return this.halted
  }

  isPaused(): boolean {
    return this.paused
  }

  isBlocked(): boolean {
    return this.halted || this.paused
  }

  getState(): EmergencyStopState {
    return {
      halted: this.halted,
      paused: this.paused,
      haltReason: this.haltReason,
      pauseReason: this.pauseReason,
      haltedAtMs: this.haltedAtMs,
      pausedAtMs: this.pausedAtMs,
      lastEscAtMs: this.lastEscAtMs,
    }
  }

  reset(): void {
    this.halted = false
    this.paused = false
    this.haltReason = null
    this.pauseReason = null
    this.haltedAtMs = null
    this.pausedAtMs = null
    this.lastEscAtMs = null
  }
}

export type ComputerControlMode = 'dry-run' | 'guide' | 'drive'

export interface PrivateWindowBinding {
  pid: number
  startTime: number
  processName?: string
  hwnd?: number
}

export interface LiveWindowIdentity {
  pid?: number
  startTime?: number
  processName?: string
  hwnd?: number
  title?: string
}

export interface ScreenBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface SafetyGuardOptions {
  safetyMode?: 'strict' | 'standard'
  controlMode?: ComputerControlMode
  privateBinding?: PrivateWindowBinding | null
  screenBounds?: ScreenBounds
  doubleEscWindowMs?: number
  latch?: EmergencyStopLatch
}

export type HighRiskCategory =
  | 'send_message_or_email'
  | 'delete_or_destroy'
  | 'payment_or_purchase'
  | 'password_or_credential'
  | 'destructive_shortcut'

export interface SafetyCheckRequest {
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
    | 'intent'
  coordinate?: [number, number]
  text?: string
  keys?: string[]
  shortcut?: string
  intentText?: string
  targetRole?: string
  targetName?: string
  isPasswordField?: boolean
  confirmed?: boolean
  liveWindow?: LiveWindowIdentity
}

export interface SafetyVerdict {
  allowed: boolean
  requiresConfirmation: boolean
  blockedByEmergencyStop: boolean
  blockedByUserInterrupt: boolean
  blockedByInvalidCoordinate: boolean
  blockedByGuideMode?: boolean
  blockedByPrivateBinding?: boolean
  riskCategory?: HighRiskCategory
  reason?: string
}

const DEFAULT_SCREEN_BOUNDS: ScreenBounds = {
  minX: 0,
  minY: 0,
  maxX: 10000,
  maxY: 10000,
}

const DESTRUCTIVE_SHORTCUTS = new Set<string>([
  'alt+f4',
  'shift+delete',
  'shift+del',
  'ctrl+alt+delete',
  'ctrl+alt+del',
  'cmd+q',
  'cmd+backspace',
  'cmd+shift+backspace',
  'win+l',
  'super+l',
])

const MODIFIER_ORDER: Record<string, number> = {
  ctrl: 1,
  control: 1,
  alt: 2,
  option: 2,
  shift: 3,
  cmd: 4,
  meta: 4,
  win: 4,
  super: 4,
}

function canonicalizeShortcut(keys?: string[], shortcut?: string): string | null {
  const rawParts = keys && keys.length > 0
    ? keys
    : shortcut
      ? shortcut.split('+')
      : []

  if (rawParts.length === 0) return null

  const normalized = rawParts
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => {
      if (part === 'control') return 'ctrl'
      if (part === 'command' || part === 'meta') return 'cmd'
      if (part === 'option') return 'alt'
      if (part === 'del') return 'delete'
      return part
    })

  if (normalized.length === 0) return null

  const modifiers = normalized
    .filter((token) => token in MODIFIER_ORDER)
    .sort((a, b) => (MODIFIER_ORDER[a] ?? 99) - (MODIFIER_ORDER[b] ?? 99))
  const nonModifiers = normalized.filter((token) => !(token in MODIFIER_ORDER))

  return [...modifiers, ...nonModifiers].join('+')
}

const PASSWORD_RISK_RE =
  /\b(password|passcode|pin\s*code|secret\s*key|api\s*key|credential|cvv|otp|2fa|auth\s*token)\b|密码|口令|验证码/i

const PAYMENT_RISK_RE =
  /\b(pay\s*now|checkout|purchase|buy\s*now|place\s*order|confirm\s*payment|transfer\s*money|wire\s*transfer|submit\s*order|complete\s*payment|credit\s*card)\b|支付|付款|结账|转账|下单|购买/i

const DELETE_RISK_RE =
  /\b(delete|remove\s+file|rm\s+-rf|erase|wipe|format\s+disk|drop\s+table|empty\s+trash|permanently\s+delete|destroy|uninstall)\b|删除|彻底删除|清空回收站|格式化/i

const SEND_RISK_RE =
  /\b(send\s+(?:email|mail|message|dm|reply|sms|chat|now)|post\s+tweet|publish\s+post|submit\s+message)\b|^(?:send|send\s+email|send\s+message|发送|发邮件|发消息)$/i

function detectHighRisk(req: SafetyCheckRequest): { category: HighRiskCategory; reason: string } | null {
  const shortcutKey = canonicalizeShortcut(req.keys, req.shortcut)
  if (shortcutKey && DESTRUCTIVE_SHORTCUTS.has(shortcutKey)) {
    return {
      category: 'destructive_shortcut',
      reason: `Destructive shortcut "${shortcutKey}" requires explicit confirmation`,
    }
  }

  const descriptorText = [req.intentText, req.targetName, req.targetRole]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')

  if (req.isPasswordField || PASSWORD_RISK_RE.test(descriptorText)) {
    return {
      category: 'password_or_credential',
      reason: 'Interacting with a password or credential field requires explicit confirmation',
    }
  }

  if (PAYMENT_RISK_RE.test(descriptorText)) {
    return {
      category: 'payment_or_purchase',
      reason: 'Payment or purchase action requires explicit confirmation',
    }
  }

  if (DELETE_RISK_RE.test(descriptorText)) {
    return {
      category: 'delete_or_destroy',
      reason: 'Deleting files or destructive action requires explicit confirmation',
    }
  }

  if (SEND_RISK_RE.test(descriptorText)) {
    return {
      category: 'send_message_or_email',
      reason: 'Sending messages or emails requires explicit confirmation',
    }
  }

  // Also inspect intent text for explicit destructive shortcut mentions
  if (req.intentText) {
    const lowerIntent = req.intentText.toLowerCase()
    if (
      /\balt\s*\+\s*f4\b/.test(lowerIntent) ||
      /\bshift\s*\+\s*(?:delete|del)\b/.test(lowerIntent) ||
      /\bctrl\s*\+\s*alt\s*\+\s*(?:delete|del)\b/.test(lowerIntent)
    ) {
      return {
        category: 'destructive_shortcut',
        reason: `Destructive shortcut in intent "${req.intentText}" requires explicit confirmation`,
      }
    }
  }

  return null
}

const NON_INPUT_ACTION_TYPES = new Set<SafetyCheckRequest['type']>([
  'clipboard_get',
  'wait_ms',
])

function isInputPostingAction(type: SafetyCheckRequest['type']): boolean {
  return !NON_INPUT_ACTION_TYPES.has(type)
}

export class ComputerSafetyGuard {
  private readonly safetyMode: 'strict' | 'standard'
  private controlMode: ComputerControlMode
  private privateBinding: PrivateWindowBinding | null
  private screenBounds: ScreenBounds
  private readonly latch: EmergencyStopLatch

  constructor(options: SafetyGuardOptions = {}) {
    this.safetyMode = options.safetyMode ?? 'strict'
    this.controlMode = options.controlMode ?? 'drive'
    this.privateBinding = options.privateBinding ? { ...options.privateBinding } : null
    this.screenBounds = options.screenBounds
      ? { ...options.screenBounds }
      : { ...DEFAULT_SCREEN_BOUNDS }
    this.latch = options.latch ?? new EmergencyStopLatch({
      doubleEscWindowMs: options.doubleEscWindowMs,
    })
  }

  getSafetyMode(): 'strict' | 'standard' {
    return this.safetyMode
  }

  getControlMode(): ComputerControlMode {
    return this.controlMode
  }

  setControlMode(mode: ComputerControlMode): void {
    this.controlMode = mode
  }

  bindPrivateTarget(binding: PrivateWindowBinding): void {
    this.privateBinding = { ...binding }
  }

  clearPrivateTarget(): void {
    this.privateBinding = null
  }

  getPrivateTarget(): PrivateWindowBinding | null {
    return this.privateBinding ? { ...this.privateBinding } : null
  }

  /**
   * Freefall Private-mode fail-closed invariant:
   * verifies that the live target window still matches the bound `(pid, startTime)` (and optional `hwnd`),
   * blocking foreign windows and PID reuse immediately.
   */
  verifyPrivateTarget(liveWindow?: LiveWindowIdentity): { ok: true } | { ok: false; reason: string } {
    if (!this.privateBinding) {
      return { ok: true }
    }
    if (!liveWindow || typeof liveWindow.pid !== 'number' || typeof liveWindow.startTime !== 'number') {
      return {
        ok: false,
        reason: `Private mode fail-closed: missing live window (pid, startTime) for bound PID ${this.privateBinding.pid}`,
      }
    }
    if (liveWindow.pid !== this.privateBinding.pid) {
      return {
        ok: false,
        reason: `Private mode fail-closed: active PID ${liveWindow.pid} does not match bound PID ${this.privateBinding.pid}`,
      }
    }
    if (liveWindow.startTime !== this.privateBinding.startTime) {
      return {
        ok: false,
        reason: `Private mode fail-closed: PID ${liveWindow.pid} start_time mismatch (process exited or PID reused)`,
      }
    }
    if (
      this.privateBinding.hwnd !== undefined &&
      liveWindow.hwnd !== undefined &&
      liveWindow.hwnd !== this.privateBinding.hwnd
    ) {
      return {
        ok: false,
        reason: `Private mode fail-closed: window HWND ${liveWindow.hwnd} does not match bound HWND ${this.privateBinding.hwnd}`,
      }
    }
    return { ok: true }
  }

  getLatch(): EmergencyStopLatch {
    return this.latch
  }

  setScreenBounds(bounds: ScreenBounds): void {
    this.screenBounds = { ...bounds }
  }

  getScreenBounds(): ScreenBounds {
    return { ...this.screenBounds }
  }

  validateCoordinate(coordinate: [number, number]): boolean {
    const [x, y] = coordinate
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return false
    }
    return (
      x >= this.screenBounds.minX &&
      y >= this.screenBounds.minY &&
      x < this.screenBounds.maxX &&
      y < this.screenBounds.maxY
    )
  }

  recordEscapeKey(nowMs?: number): EscapeKeyResult {
    return this.latch.recordEscapeKey(nowMs)
  }

  triggerUserInterrupt(reason?: string, nowMs?: number): void {
    this.latch.triggerUserInterrupt(reason, nowMs)
  }

  reset(): void {
    this.latch.reset()
  }

  evaluate(request: SafetyCheckRequest): SafetyVerdict {
    const latchState = this.latch.getState()

    if (latchState.halted) {
      return {
        allowed: false,
        requiresConfirmation: false,
        blockedByEmergencyStop: true,
        blockedByUserInterrupt: false,
        blockedByInvalidCoordinate: false,
        reason: latchState.haltReason ?? 'Emergency stop active',
      }
    }

    if (latchState.paused) {
      return {
        allowed: false,
        requiresConfirmation: false,
        blockedByEmergencyStop: false,
        blockedByUserInterrupt: true,
        blockedByInvalidCoordinate: false,
        reason: latchState.pauseReason ?? 'Automation paused due to user interrupt',
      }
    }

    if (this.controlMode === 'guide' && isInputPostingAction(request.type)) {
      return {
        allowed: false,
        requiresConfirmation: false,
        blockedByEmergencyStop: false,
        blockedByUserInterrupt: false,
        blockedByInvalidCoordinate: false,
        blockedByGuideMode: true,
        reason: `Guide mode never posts input (refused "${request.type}"); switch controlMode to "drive" or "dry-run"`,
      }
    }

    if (this.privateBinding && isInputPostingAction(request.type)) {
      const bindingCheck = this.verifyPrivateTarget(request.liveWindow)
      if (!bindingCheck.ok) {
        return {
          allowed: false,
          requiresConfirmation: false,
          blockedByEmergencyStop: false,
          blockedByUserInterrupt: false,
          blockedByInvalidCoordinate: false,
          blockedByPrivateBinding: true,
          reason: bindingCheck.reason,
        }
      }
    }

    if (request.coordinate !== undefined && !this.validateCoordinate(request.coordinate)) {
      return {
        allowed: false,
        requiresConfirmation: false,
        blockedByEmergencyStop: false,
        blockedByUserInterrupt: false,
        blockedByInvalidCoordinate: true,
        reason: `Invalid coordinate [${request.coordinate[0]}, ${request.coordinate[1]}] outside bounds [${this.screenBounds.minX}..${this.screenBounds.maxX}, ${this.screenBounds.minY}..${this.screenBounds.maxY})`,
      }
    }

    const highRisk = detectHighRisk(request)
    if (highRisk) {
      if (request.confirmed === true) {
        return {
          allowed: true,
          requiresConfirmation: false,
          blockedByEmergencyStop: false,
          blockedByUserInterrupt: false,
          blockedByInvalidCoordinate: false,
          riskCategory: highRisk.category,
        }
      }
      return {
        allowed: false,
        requiresConfirmation: true,
        blockedByEmergencyStop: false,
        blockedByUserInterrupt: false,
        blockedByInvalidCoordinate: false,
        riskCategory: highRisk.category,
        reason: highRisk.reason,
      }
    }

    return {
      allowed: true,
      requiresConfirmation: false,
      blockedByEmergencyStop: false,
      blockedByUserInterrupt: false,
      blockedByInvalidCoordinate: false,
    }
  }
}

// ============================================================================
// 5. Six-Clock Telemetry (Freefall Pattern -> <scaleDir>/telemetry/cua-clocks.jsonl)
// ============================================================================

export interface CuaClockTrace {
  timestamp?: string
  actionType?: string
  intent?: string
  observeMs: number
  transportMs: number
  inferMs: number
  dispatchMs: number
  appResponseMs: number
  feedbackMs: number
  totalMs: number
  shortcutBypassed: boolean
  frameSkipped?: boolean
  success?: boolean
  bridge?: string
}

export interface RecordedCuaClockTrace extends CuaClockTrace {
  timestamp: string
}

export interface CuaClockRecordResult {
  path: string
  entry: RecordedCuaClockTrace
}

export interface CuaTelemetrySummary {
  count: number
  shortcutBypassCount: number
  shortcutBypassRate: number
  frameSkippedCount: number
  avgObserveMs: number
  avgTransportMs: number
  avgInferMs: number
  avgDispatchMs: number
  avgAppResponseMs: number
  avgFeedbackMs: number
  avgTotalMs: number
  p95TotalMs: number
  telemetryPath?: string
}

function sanitizeClockMs(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.round(value * 1000) / 1000
}

export function getCuaClockTelemetryPath(scaleDir: string): string {
  return join(scaleDir, 'telemetry', 'cua-clocks.jsonl')
}

export function recordCuaClockTrace(
  scaleDir: string,
  trace: CuaClockTrace
): CuaClockRecordResult {
  const filePath = getCuaClockTelemetryPath(scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })

  const entry: RecordedCuaClockTrace = {
    timestamp: trace.timestamp ?? new Date().toISOString(),
    ...(trace.actionType !== undefined ? { actionType: trace.actionType } : {}),
    ...(trace.intent !== undefined ? { intent: trace.intent } : {}),
    observeMs: sanitizeClockMs(trace.observeMs),
    transportMs: sanitizeClockMs(trace.transportMs),
    inferMs: sanitizeClockMs(trace.inferMs),
    dispatchMs: sanitizeClockMs(trace.dispatchMs),
    appResponseMs: sanitizeClockMs(trace.appResponseMs),
    feedbackMs: sanitizeClockMs(trace.feedbackMs),
    totalMs: sanitizeClockMs(trace.totalMs),
    shortcutBypassed: Boolean(trace.shortcutBypassed),
    ...(trace.frameSkipped !== undefined ? { frameSkipped: trace.frameSkipped } : {}),
    ...(trace.success !== undefined ? { success: trace.success } : {}),
    ...(trace.bridge !== undefined ? { bridge: trace.bridge } : {}),
  }

  appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf-8')
  return { path: filePath, entry }
}

export function readCuaClockTraces(scaleDir: string): RecordedCuaClockTrace[] {
  const filePath = getCuaClockTelemetryPath(scaleDir)
  if (!existsSync(filePath)) return []
  const lines = readFileSync(filePath, 'utf-8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const traces: RecordedCuaClockTrace[] = []
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as RecordedCuaClockTrace
      if (typeof parsed.totalMs === 'number') {
        traces.push(parsed)
      }
    } catch {
      // Skip malformed lines cleanly
    }
  }
  return traces
}

export function summarizeCuaClockTraces(
  traces: readonly CuaClockTrace[],
  telemetryPath?: string
): CuaTelemetrySummary {
  const count = traces.length
  if (count === 0) {
    return {
      count: 0,
      shortcutBypassCount: 0,
      shortcutBypassRate: 0,
      frameSkippedCount: 0,
      avgObserveMs: 0,
      avgTransportMs: 0,
      avgInferMs: 0,
      avgDispatchMs: 0,
      avgAppResponseMs: 0,
      avgFeedbackMs: 0,
      avgTotalMs: 0,
      p95TotalMs: 0,
      ...(telemetryPath ? { telemetryPath } : {}),
    }
  }

  let observeSum = 0
  let transportSum = 0
  let inferSum = 0
  let dispatchSum = 0
  let appResponseSum = 0
  let feedbackSum = 0
  let totalSum = 0
  let shortcutBypassCount = 0
  let frameSkippedCount = 0
  const totals: number[] = []

  for (const t of traces) {
    observeSum += t.observeMs
    transportSum += t.transportMs
    inferSum += t.inferMs
    dispatchSum += t.dispatchMs
    appResponseSum += t.appResponseMs
    feedbackSum += t.feedbackMs
    totalSum += t.totalMs
    totals.push(t.totalMs)
    if (t.shortcutBypassed) shortcutBypassCount += 1
    if (t.frameSkipped) frameSkippedCount += 1
  }

  totals.sort((a, b) => a - b)
  const p95Index = Math.min(totals.length - 1, Math.floor(totals.length * 0.95))
  const round2 = (n: number): number => Math.round(n * 100) / 100

  return {
    count,
    shortcutBypassCount,
    shortcutBypassRate: round2(shortcutBypassCount / count),
    frameSkippedCount,
    avgObserveMs: round2(observeSum / count),
    avgTransportMs: round2(transportSum / count),
    avgInferMs: round2(inferSum / count),
    avgDispatchMs: round2(dispatchSum / count),
    avgAppResponseMs: round2(appResponseSum / count),
    avgFeedbackMs: round2(feedbackSum / count),
    avgTotalMs: round2(totalSum / count),
    p95TotalMs: round2(totals[p95Index] ?? 0),
    ...(telemetryPath ? { telemetryPath } : {}),
  }
}
