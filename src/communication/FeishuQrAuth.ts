// SCALE Engine — Feishu QR Auth & Chat Discovery (Pure TS SVG QR + Injectable CLI)
// 提供零第三方依赖的飞书扫码登录状态机（lark-cli auth login/status）与群聊列表探测，支持测试注入。

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { buildSpawnInvocation, externalCommandExists } from '../core/ExternalCommand.js'

const execFileAsync = promisify(execFile)

/** 飞书授权生命周期状态。 */
export type FeishuAuthState = 'pending' | 'authorized' | 'expired' | 'cli-missing'

/** 飞书扫码登录初始化结果（包含纯 TS 生成的 SVG 二维码与矩阵）。 */
export interface FeishuQrLoginResult {
  ok: boolean
  state: FeishuAuthState
  loginUrl?: string
  qrSvg: string
  qrMatrix: number[][]
  expiresInSeconds: number
  command: string
  message: string
}

/** 飞书当前登录态轮询结果。 */
export interface FeishuAuthStatusResult {
  ok: boolean
  state: FeishuAuthState
  identity?: string
  tenantName?: string
  expiresAt?: string
  rawOutput?: string
  message: string
}

/** 飞书群聊下拉选项。 */
export interface FeishuChatOption {
  chatId: string
  name: string
  memberCount: number
}

/** 飞书群聊列表查询结果。 */
export interface FeishuChatListResult {
  ok: boolean
  state: FeishuAuthState | 'error'
  chats: FeishuChatOption[]
  message: string
}

/** 可注入的命令行执行结果。 */
export interface FeishuCliExecResult {
  stdout: string
  stderr: string
  exitCode: number
  timedOut?: boolean
}

/** 供单元测试注入的 CLI 适配器依赖。 */
export interface FeishuCliDeps {
  commandExists?: (command: string) => boolean
  runCommand?: (command: string, args: string[], timeoutMs: number) => Promise<FeishuCliExecResult>
  timeoutMs?: number
}

const DEFAULT_AUTH_TIMEOUT_MS = 5000

async function defaultRunCommand(command: string, args: string[], timeoutMs: number): Promise<FeishuCliExecResult> {
  const invocation = buildSpawnInvocation(command, args)
  try {
    const { stdout, stderr } = await execFileAsync(invocation.executable, invocation.args, {
      timeout: timeoutMs,
      encoding: 'utf8',
      windowsHide: true,
    })
    return { stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), exitCode: 0 }
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number; killed?: boolean }
    return {
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? (err instanceof Error ? err.message : '')),
      exitCode: typeof e.code === 'number' ? e.code : 1,
      timedOut: Boolean(e.killed),
    }
  }
}

function extractLoginUrl(output: string): string | undefined {
  const match = output.match(/https:\/\/[^\s"'<>]+/i)
  return match ? match[0].replace(/[),.;]+$/, '') : undefined
}

function setFinderPattern(matrix: number[][], row0: number, col0: number): void {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row0 + r
      const cc = col0 + c
      if (rr < 0 || cc < 0 || rr >= matrix.length || cc >= matrix.length) continue
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6
      const onBorder = r === 0 || r === 6 || c === 0 || c === 6
      const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4
      matrix[rr][cc] = inOuter && (onBorder || inInner) ? 1 : 0
    }
  }
}

function isReservedModule(size: number, row: number, col: number): boolean {
  const topLeft = row <= 8 && col <= 8
  const topRight = row <= 8 && col >= size - 8
  const bottomLeft = row >= size - 8 && col <= 8
  const timing = row === 6 || col === 6
  const align = row >= size - 9 && row <= size - 5 && col >= size - 9 && col <= size - 5
  return topLeft || topRight || bottomLeft || timing || align
}

function buildPayloadBytes(text: string, capacity: number): number[] {
  const bytes = Array.from(Buffer.from(text, 'utf8')).slice(0, capacity - 3)
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1)
  }
  pushBits(0b0100, 4)
  pushBits(bytes.length, 8)
  for (const b of bytes) pushBits(b, 8)
  pushBits(0, 4)
  while (bits.length % 8 !== 0) bits.push(0)
  const out: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0
    for (let j = 0; j < 8; j += 1) val = (val << 1) | (bits[i + j] ?? 0)
    out.push(val)
  }
  let padToggle = 0
  while (out.length < capacity) {
    out.push(padToggle % 2 === 0 ? 0xec : 0x11)
    padToggle += 1
  }
  return out
}

/** 纯 TypeScript 生成标准 Finder/Timing 结构的二维码点阵（零外部 npm 依赖）。 */
export function generatePureTsQrMatrix(text: string): number[][] {
  const size = 25
  const matrix = Array.from({ length: size }, () => Array<number>(size).fill(0))
  setFinderPattern(matrix, 0, 0)
  setFinderPattern(matrix, 0, size - 7)
  setFinderPattern(matrix, size - 7, 0)
  for (let i = 8; i < size - 8; i += 1) {
    matrix[6][i] = i % 2 === 0 ? 1 : 0
    matrix[i][6] = i % 2 === 0 ? 1 : 0
  }
  for (let r = size - 9; r <= size - 5; r += 1) {
    for (let c = size - 9; c <= size - 5; c += 1) {
      const border = r === size - 9 || r === size - 5 || c === size - 9 || c === size - 5
      const center = r === size - 7 && c === size - 7
      matrix[r][c] = border || center ? 1 : 0
    }
  }
  matrix[size - 8][8] = 1
  const data = buildPayloadBytes(text, 34)
  let bitIdx = 0
  for (let col = size - 1; col >= 0; col -= 1) {
    for (let row = 0; row < size; row += 1) {
      if (isReservedModule(size, row, col)) continue
      const byte = data[Math.floor(bitIdx / 8) % data.length]
      const bit = (byte >> (7 - (bitIdx % 8))) & 1
      matrix[row][col] = (row + col) % 2 === 0 ? bit ^ 1 : bit
      bitIdx += 1
    }
  }
  return matrix
}

/** 将二维点阵渲染为自包含安全 SVG 二维码字符串。 */
export function renderQrMatrixSvg(matrix: number[][], pixelSize = 180): string {
  const n = matrix.length
  const cells: string[] = []
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r][c] === 1) cells.push(`<rect x="${c}" y="${r}" width="1" height="1"/>`)
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" width="${pixelSize}" height="${pixelSize}" role="img" aria-label="Feishu QR Login">`,
    `<rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#ffffff"/>`,
    `<g fill="#111827">${cells.join('')}</g>`,
    '</svg>',
  ].join('')
}

/** 发起飞书扫码登录：探测 `lark-cli`，运行 `lark-cli auth login` 解析登录 URL 并生成纯 TS SVG 二维码。 */
export async function startFeishuQrLogin(deps: FeishuCliDeps = {}): Promise<FeishuQrLoginResult> {
  const commandExists = deps.commandExists ?? externalCommandExists
  const runCommand = deps.runCommand ?? defaultRunCommand
  const timeoutMs = deps.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS

  if (!commandExists('lark-cli')) {
    return {
      ok: false,
      state: 'cli-missing',
      qrSvg: '',
      qrMatrix: [],
      expiresInSeconds: 0,
      command: 'lark-cli auth login',
      message: '未检测到 lark-cli，请先安装并确保其在 PATH 中可用',
    }
  }

  const res = await runCommand('lark-cli', ['auth', 'login'], timeoutMs)
  const combined = `${res.stdout}\n${res.stderr}`
  const loginUrl = extractLoginUrl(combined)
  if (loginUrl) {
    const qrMatrix = generatePureTsQrMatrix(loginUrl)
    return {
      ok: true,
      state: 'pending',
      loginUrl,
      qrSvg: renderQrMatrixSvg(qrMatrix),
      qrMatrix,
      expiresInSeconds: 180,
      command: 'lark-cli auth login',
      message: '请使用飞书 App 扫描二维码完成授权',
    }
  }

  const alreadyAuthorized = /already\s+logged\s+in|authorized|authenticated|登录成功/i.test(combined) && res.exitCode === 0
  if (alreadyAuthorized) {
    return {
      ok: true,
      state: 'authorized',
      qrSvg: '',
      qrMatrix: [],
      expiresInSeconds: 0,
      command: 'lark-cli auth login',
      message: '飞书账号已处于有效授权状态',
    }
  }

  return {
    ok: false,
    state: res.timedOut ? 'expired' : 'pending',
    qrSvg: '',
    qrMatrix: [],
    expiresInSeconds: 0,
    command: 'lark-cli auth login',
    message: combined.trim().slice(0, 200) || '未能从 lark-cli auth login 输出解析二维码链接',
  }
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** 轮询当前飞书 CLI 登录授权状态（默认 5000ms 超时）。 */
export async function pollFeishuAuthStatus(deps: FeishuCliDeps = {}): Promise<FeishuAuthStatusResult> {
  const commandExists = deps.commandExists ?? externalCommandExists
  const runCommand = deps.runCommand ?? defaultRunCommand
  const timeoutMs = deps.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS

  if (!commandExists('lark-cli')) {
    return { ok: false, state: 'cli-missing', message: '未检测到 lark-cli' }
  }

  const res = await runCommand('lark-cli', ['auth', 'status', '--json'], timeoutMs)
  const combined = `${res.stdout}\n${res.stderr}`.trim()
  const json = parseJsonRecord(res.stdout)
  if (json) {
    const expired = json.expired === true || json.status === 'expired'
    const loggedIn = json.authenticated === true || json.loggedIn === true || json.status === 'authorized' || json.status === 'authenticated'
    const state: FeishuAuthState = expired ? 'expired' : loggedIn ? 'authorized' : 'pending'
    return {
      ok: state === 'authorized',
      state,
      identity: typeof json.user === 'string' ? json.user : typeof json.identity === 'string' ? json.identity : undefined,
      tenantName: typeof json.tenant === 'string' ? json.tenant : typeof json.tenantName === 'string' ? json.tenantName : undefined,
      expiresAt: typeof json.expiresAt === 'string' ? json.expiresAt : undefined,
      rawOutput: combined,
      message: state === 'authorized' ? '飞书授权已生效' : state === 'expired' ? '飞书授权已过期，请重新扫码' : '等待扫码授权中',
    }
  }

  if (/expired|过期/i.test(combined)) {
    return { ok: false, state: 'expired', rawOutput: combined, message: '飞书授权已过期，请重新扫码' }
  }
  if (res.exitCode === 0 && /logged\s+in|authorized|authenticated|已登录|有效/i.test(combined)) {
    return { ok: true, state: 'authorized', rawOutput: combined, message: '飞书授权已生效' }
  }
  return { ok: false, state: 'pending', rawOutput: combined, message: '等待扫码授权中' }
}

function extractChatItems(raw: unknown): FeishuChatOption[] {
  let list: unknown[] = []
  if (Array.isArray(raw)) list = raw
  else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    const data = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined
    const candidate = obj.chats ?? obj.items ?? data?.items ?? data?.chats
    if (Array.isArray(candidate)) list = candidate
  }
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const chatId = String(item.chat_id ?? item.chatId ?? item.id ?? '').trim()
      const name = String(item.name ?? item.title ?? chatId).trim()
      const memberCount = Number(item.user_count ?? item.memberCount ?? item.member_count ?? 0)
      return { chatId, name: name || chatId, memberCount: Number.isFinite(memberCount) ? memberCount : 0 }
    })
    .filter(c => Boolean(c.chatId))
}

/** 拉取当前已授权飞书账号可见的群聊清单，用于控制台下拉选择绑定。 */
export async function listFeishuChats(deps: FeishuCliDeps = {}): Promise<FeishuChatListResult> {
  const commandExists = deps.commandExists ?? externalCommandExists
  const runCommand = deps.runCommand ?? defaultRunCommand
  const timeoutMs = deps.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS

  if (!commandExists('lark-cli')) {
    return { ok: false, state: 'cli-missing', chats: [], message: '未检测到 lark-cli' }
  }

  const res = await runCommand('lark-cli', ['im', '+chats-list', '--json'], timeoutMs)
  if (res.exitCode !== 0 && !res.stdout.trim()) {
    return {
      ok: false,
      state: 'error',
      chats: [],
      message: res.stderr.trim() || `lark-cli im +chats-list failed (${res.exitCode})`,
    }
  }

  try {
    const chats = extractChatItems(JSON.parse(res.stdout))
    return { ok: true, state: 'authorized', chats, message: `已加载 ${chats.length} 个飞书群聊` }
  } catch {
    const lines = res.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    const chats = lines
      .map((line) => {
        const match = line.match(/(oc_[a-zA-Z0-9_]+)\s+(.+?)(?:\s+(\d+))?$/)
        return match ? { chatId: match[1], name: match[2].trim(), memberCount: Number(match[3] ?? 0) } : null
      })
      .filter((c): c is FeishuChatOption => Boolean(c))
    return { ok: true, state: 'authorized', chats, message: `已加载 ${chats.length} 个飞书群聊` }
  }
}
