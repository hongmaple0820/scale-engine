// SCALE Engine — Craftsmanship Gate
// 分级硬拦截引擎：
//   - PreToolUse：阻断仓库内写临时文件、硬编码密钥、危险命令
//   - PostToolUse / Stop：基于 git diff 增量扫描多余 UI 小字、前端写死业务数值、超长/深嵌套函数、公共方法缺中文注释、明显重复逻辑
//   - 双出路引导 + 同会话同规则连续拦截 2 次触发防死循环逃生舱，强制停止重试并向用户汇报选项。

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { readOverridesFile, type CustomRuleEntry, type RuleSeverity } from '../standards/GlobalStandardsManager.js'
import { listCandidates, recordStandardObservation } from '../standards/StandardsEvolution.js'

export type CraftsmanshipEvent =
  | 'SessionStart'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PreInvocation'
  | 'Stop'

export interface CraftsmanshipFinding {
  ruleId: string
  severity: Exclude<RuleSeverity, 'off'>
  file?: string
  line?: number
  message: string
  optionA: string
  optionB: string
}

export interface CraftsmanshipHookPayload {
  hookEventName?: string
  hook_event_name?: string
  conversationId?: string
  session_id?: string
  cwd?: string
  workspacePaths?: string[]
  continuationActive?: boolean
  toolCall?: { id?: string; name?: string; args?: Record<string, unknown> }
  toolName?: string
  tool_name?: string
  toolInput?: Record<string, unknown>
  tool_input?: Record<string, unknown>
}

interface SessionRuleState {
  consecutiveHits: Record<string, number>
  escalatedRules: string[]
  lastWarnings: string[]
  updatedAt: string
}

const TEMP_FILE_PATTERN = /(^|[\\/])(\.tmp-[^\\/]+|tmp_[^\\/]+|temp_[^\\/]+|debug_[^\\/]+\.(py|js|mjs|ts|sh)|_probe[^\\/]*\.(ps1|py|js))$/i
const SECRET_LINE_PATTERN = /(?:api[_-]?key|secret|password|token|private[_-]?key)\s*[:=]\s*['"`][A-Za-z0-9_\-./+=]{12,}['"`]/i
const DANGEROUS_CMD_PATTERN = /(rm\s+-rf\s+\/|git\s+push\s+.*--force\s+.*(main|master)|drop\s+table\s+|truncate\s+table\s+|delete\s+from\s+\w+\s*;)/i

const UNSOLICITED_HINT_PATTERN = /(<span\b[^>]*class=["'][^"']*(?:form-hint|field-tip|help-tip)[^"']*["']|<el-alert\b)/i
const INTERNAL_JARGON_PATTERN = /(tb_[a-z_]+|config_json|不涉及资金|定时任务\s*\d{1,2}:\d{2}|次日\s*12:00\s*后出榜)/
const HARDCODED_BIZ_VALUE_PATTERN = /(\{\s*1\s*:\s*\d{3,5}\s*,\s*2\s*:\s*\d{3,5}|['"`]¥\s*\d+\s*[~～-]\s*\d+['"`])/

const FRONTEND_EXTS = new Set(['.vue', '.jsx', '.tsx', '.js', '.ts', '.html'])
const CODE_EXTS = new Set(['.java', '.ts', '.tsx', '.js', '.jsx', '.vue', '.py', '.go'])

/**
 * 兼容 Windows/Unix 探测可用的 git 可执行路径，支持 GIT_BIN 与常见 Windows 安装目录，找不到时返回 null（安全降级）。
 */
function collectPortableGitCandidates(): string[] {
  const ipcRoot = join(homedir(), '.dsh', 'dsh-ops', 'bash-ipc')
  if (!existsSync(ipcRoot)) return []
  try {
    const out: string[] = []
    for (const entry of readdirSync(ipcRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      out.push(join(ipcRoot, entry.name, 'cmd', 'git.exe'))
      out.push(join(ipcRoot, entry.name, 'bin', 'git.exe'))
    }
    return out
  } catch {
    return []
  }
}

export function resolveGitBinary(): string | null {
  const candidates = process.platform === 'win32'
    ? Array.from(new Set([
        process.env.GIT_BIN,
        'git',
        process.env.ProgramFiles ? join(process.env.ProgramFiles, 'Git', 'cmd', 'git.exe') : '',
        process.env['ProgramFiles(x86)'] ? join(process.env['ProgramFiles(x86)'], 'Git', 'cmd', 'git.exe') : '',
        process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe') : '',
        join(homedir(), 'scoop', 'shims', 'git.exe'),
        'C:\\ProgramData\\chocolatey\\bin\\git.exe',
        'D:\\Program Files\\Git\\cmd\\git.exe',
        'D:\\Git\\cmd\\git.exe',
        'C:\\Program Files\\Git\\cmd\\git.exe',
        'C:\\Git\\cmd\\git.exe',
        ...collectPortableGitCandidates(),
      ].filter((item): item is string => Boolean(item))))
    : Array.from(new Set([process.env.GIT_BIN, 'git'].filter((item): item is string => Boolean(item))))
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], {
        stdio: ['ignore', 'ignore', 'ignore'],
        windowsHide: true,
        timeout: 5000,
      })
      return bin
    } catch {
      // try next candidate
    }
  }
  return null
}

/**
 * 读取项目工作区当前相对 HEAD 的增量变更文件与新增行。
 */
export function readIncrementalDiff(projectDir: string): {
  changedFiles: string[]
  addedLinesByFile: Map<string, Array<{ line: number; text: string }>>
} {
  const addedLinesByFile = new Map<string, Array<{ line: number; text: string }>>()
  const gitBin = resolveGitBinary()
  if (!gitBin || !existsSync(projectDir)) {
    return { changedFiles: [], addedLinesByFile }
  }
  try {
    execFileSync(gitBin, ['-C', projectDir, 'rev-parse', '--is-inside-work-tree'], {
      stdio: ['ignore', 'ignore', 'ignore'],
    })
  } catch {
    return { changedFiles: [], addedLinesByFile }
  }

  let patch = ''
  try {
    patch = execFileSync(gitBin, ['-C', projectDir, 'diff', '--unified=0', '--no-color', 'HEAD', '--'], {
      encoding: 'utf-8',
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    patch = ''
  }

  let currentFile = ''
  let currentLine = 0
  for (const rawLine of patch.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim()
      if (!addedLinesByFile.has(currentFile)) addedLinesByFile.set(currentFile, [])
      continue
    }
    const hunkMatch = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rawLine)
    if (hunkMatch) {
      currentLine = Number(hunkMatch[1])
      continue
    }
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      if (currentFile) {
        addedLinesByFile.get(currentFile)!.push({ line: currentLine, text: rawLine.slice(1) })
      }
      currentLine += 1
    }
  }

  let untracked: string[] = []
  try {
    untracked = execFileSync(gitBin, ['-C', projectDir, 'ls-files', '--others', '--exclude-standard'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  } catch {
    untracked = []
  }

  const changedFiles = Array.from(new Set([...addedLinesByFile.keys(), ...untracked]))
  return { changedFiles, addedLinesByFile }
}

/**
 * 评估 PreToolUse 工具调用（写前 / 执行前立刻阻断脏产出、密钥和危险命令）。
 */
export function evaluatePreToolUse(
  payload: CraftsmanshipHookPayload,
  options: { homeDir?: string; projectDir?: string } = {},
): CraftsmanshipFinding[] {
  const homeDir = options.homeDir ?? homedir()
  const overrides = readOverridesFile(homeDir)
  const disabled = new Set(overrides.disabledRules)
  const toolName = (payload.toolCall?.name ?? payload.toolName ?? payload.tool_name ?? '').toLowerCase()
  const args = payload.toolCall?.args ?? payload.toolInput ?? payload.tool_input ?? {}
  const findings: CraftsmanshipFinding[] = []

  const pushIfEnabled = (finding: CraftsmanshipFinding) => {
    if (disabled.has(finding.ruleId)) return
    const sevOverride = overrides.severityOverrides[finding.ruleId]
    if (sevOverride === 'off') return
    if (sevOverride) finding.severity = sevOverride
    findings.push(finding)
  }

  // 1. 危险 shell 命令检查
  const cmd = String(args.CommandLine ?? args.command ?? '')
  if (cmd && DANGEROUS_CMD_PATTERN.test(cmd)) {
    pushIfEnabled({
      ruleId: 'shield-dangerous-command',
      severity: 'block',
      message: `检测到高危破坏性命令：${cmd.slice(0, 120)}`,
      optionA: '改用非破坏性的精确范围命令（如带明确 WHERE 条件或只读查询）。',
      optionB: '若确需执行，请停下来明确告知用户影响范围并请求确认。',
    })
  }

  // 2. 收集拟写入的目标路径与内容（兼容 write_file / edit_file / fast_apply_edits）
  const writeTargets = extractWriteTargets(args, options.projectDir ?? payload.cwd ?? process.cwd())
  for (const item of writeTargets) {
    if (TEMP_FILE_PATTERN.test(item.path) && !isScratchPath(item.path)) {
      pushIfEnabled({
        ruleId: 'resource-temp-file-in-repo',
        severity: 'block',
        file: item.path,
        message: `禁止在业务仓库内创建临时脚本/探针文件 (${basename(item.path)})`,
        optionA: '将临时脚本写到 Agent 专属 scratch 目录或系统临时目录（os.tmpdir()）。',
        optionB: '如果该文件属于正式仓库工具脚本，请改用规范命名并向用户说明用途。',
      })
    }

    if (item.content && !hasAllowAnnotation(item.content, 'security-hardcoded-secret')) {
      const lines = item.content.split(/\r?\n/)
      lines.forEach((lineText, idx) => {
        if (SECRET_LINE_PATTERN.test(lineText) && !hasAllowAnnotation(lineText, 'security-hardcoded-secret')) {
          pushIfEnabled({
            ruleId: 'security-hardcoded-secret',
            severity: 'block',
            file: item.path,
            line: idx + 1,
            message: '检测到疑似硬编码密钥/Token/密码字面量',
            optionA: '改用环境变量或安全配置中心注入（如 process.env.XXX / @Value）。',
            optionB: '若确为测试假数据占位符，请使用明显非密钥占位值并告知用户或加 scale-allow:security-hardcoded-secret。',
          })
        }
      })
    }

    if (item.content) {
      applyCustomRegexRules(item.path, item.content, overrides.customRules, pushIfEnabled)
    }
  }

  return findings
}

/**
 * 增量扫描当前工作区改动（PostToolUse / Stop 使用），只检查新增或修改内容，不误伤存量代码。
 */
export function evaluateIncrementalDiff(
  projectDir: string,
  options: { homeDir?: string } = {},
): CraftsmanshipFinding[] {
  const homeDir = options.homeDir ?? homedir()
  const overrides = readOverridesFile(homeDir)
  const disabled = new Set(overrides.disabledRules)
  const findings: CraftsmanshipFinding[] = []

  const pushIfEnabled = (finding: CraftsmanshipFinding) => {
    if (disabled.has(finding.ruleId)) return
    const sevOverride = overrides.severityOverrides[finding.ruleId]
    if (sevOverride === 'off') return
    if (sevOverride) finding.severity = sevOverride
    findings.push(finding)
  }

  const { changedFiles, addedLinesByFile } = readIncrementalDiff(projectDir)

  // 检查未跟踪的临时文件
  for (const relPath of changedFiles) {
    if (TEMP_FILE_PATTERN.test(relPath)) {
      pushIfEnabled({
        ruleId: 'resource-temp-file-in-repo',
        severity: 'block',
        file: relPath,
        message: `仓库内存在未清理的临时文件：${relPath}`,
        optionA: '删除该临时文件，或移至 Agent scratch 目录。',
        optionB: '若确需保留在仓库中，请重命名为正式目录/名称并更新 .gitignore 后告知用户。',
      })
    }
  }

  const duplicateWindowMap = new Map<string, { file: string; line: number }>()

  for (const [relPath, addedLines] of addedLinesByFile.entries()) {
    if (addedLines.length === 0) continue
    const ext = extname(relPath).toLowerCase()
    const absPath = resolve(projectDir, relPath)
    const fullContent = existsSync(absPath) ? readFileSync(absPath, 'utf-8') : ''
    const fileLines = fullContent ? fullContent.split(/\r?\n/) : []

    // 1. UI 冗余小字与写死业务数值（仅前端文件）
    if (FRONTEND_EXTS.has(ext)) {
      for (const item of addedLines) {
        if (hasAllowAnnotation(item.text, 'ui-unsolicited-hint')) continue
        if (UNSOLICITED_HINT_PATTERN.test(item.text) || INTERNAL_JARGON_PATTERN.test(item.text)) {
          pushIfEnabled({
            ruleId: 'ui-unsolicited-hint',
            severity: 'block',
            file: relPath,
            line: item.line,
            message: '新增了原型未要求的小字提示（form-hint/el-alert）或暴露内部实现术语的文案',
            optionA: '移除多余小字或改为简洁人话文案，严格按原型呈现。',
            optionB: '如果该提示是用户本轮明确要求新增的，请在汇报中向用户确认或加注释 scale-allow:ui-unsolicited-hint。',
          })
        }
        if (!hasAllowAnnotation(item.text, 'ui-hardcoded-business-value') && HARDCODED_BIZ_VALUE_PATTERN.test(item.text)) {
          pushIfEnabled({
            ruleId: 'ui-hardcoded-business-value',
            severity: 'block',
            file: relPath,
            line: item.line,
            message: '前端疑似硬编码了业务金额/名次区间（违反单一数据源规范）',
            optionA: '改为从后端详情/配置接口下发并渲染。',
            optionB: '若用户明确要求仅改前端临时展示，请停下来向用户确认（或加 scale-allow:ui-hardcoded-business-value）。',
          })
        }
      }
    }

    // 2. 函数复杂度 + 公共方法注释 + 自定义正则规则
    if (CODE_EXTS.has(ext) && fileLines.length > 0) {
      const addedLineSet = new Set(addedLines.map(a => a.line))
      checkFunctionMetricsInDiff(relPath, ext, fileLines, addedLineSet, pushIfEnabled)
      checkMissingDocCommentsInDiff(relPath, ext, fileLines, addedLineSet, pushIfEnabled)
    }

    // 3. 明显重复逻辑检测（连续 8 行标准化代码完全一致）
    const normalizedLines = addedLines
      .map(a => ({ line: a.line, norm: a.text.trim().replace(/\s+/g, ' ') }))
      .filter(a => a.norm.length >= 12 && !a.norm.startsWith('import ') && !a.norm.startsWith('//'))
    for (let i = 0; i <= normalizedLines.length - 8; i += 1) {
      const block = normalizedLines.slice(i, i + 8).map(x => x.norm).join('\n')
      const prev = duplicateWindowMap.get(block)
      if (prev && (prev.file !== relPath || Math.abs(prev.line - normalizedLines[i].line) > 8)) {
        pushIfEnabled({
          ruleId: 'code-duplicate-logic',
          severity: 'block',
          file: relPath,
          line: normalizedLines[i].line,
          message: `检测到与 ${prev.file}:${prev.line} 重复的 8+ 行新增逻辑`,
          optionA: '抽离到公共 utils/composables/service 中复用。',
          optionB: '若两处仅结构碰巧相似但后续语义完全独立，向用户说明原因。',
        })
        break
      }
      duplicateWindowMap.set(block, { file: relPath, line: normalizedLines[i].line })
    }

    // 4. 用户自定义正则规则（针对本次新增行）
    const addedText = addedLines.map(a => a.text).join('\n')
    applyCustomRegexRules(relPath, addedText, overrides.customRules, pushIfEnabled)
  }

  return dedupeFindings(findings)
}

/**
 * Antigravity / Claude Hook 统一执行入口，返回各事件标准 JSON 响应对象。
 */
export function runCraftsmanshipHook(
  event: CraftsmanshipEvent,
  payload: CraftsmanshipHookPayload,
  options: { homeDir?: string; claudeStyle?: boolean } = {},
): Record<string, unknown> {
  const homeDir = options.homeDir ?? homedir()
  const sessionId = sanitizeSessionId(payload.conversationId ?? payload.session_id ?? 'default')
  const projectDir = payload.cwd ?? payload.workspacePaths?.[0] ?? process.cwd()

  if (event === 'SessionStart') {
    const overrides = readOverridesFile(homeDir)
    const pending = listCandidates({ homeDir, status: 'pending-review' }).length
    const customCount = overrides.customRules.filter(r => r.enabled).length
    const msgLines = [
      `[SCALE 工程规范已激活] 自定义规则 ${customCount} 条（~/.scale/custom-standards/）。`,
    ]
    if (pending > 0) {
      msgLines.push(`有 ${pending} 条待审核进化规范候选，可运行 \`scale standards review\` 或让我帮你逐条审核。`)
      if (options.claudeStyle) {
        msgLines.push('也可运行 `scale open` 在浏览器查看可视化面板。')
      }
    }
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: msgLines.join(' '),
          },
        },
      ],
    }
  }

  const state = readSessionRuleState(sessionId, homeDir)

  if (event === 'PreToolUse') {
    const findings = evaluatePreToolUse(payload, { homeDir, projectDir })
    const blocking = findings.filter(f => f.severity === 'block')
    if (blocking.length === 0) {
      return options.claudeStyle ? {} : { decision: 'allow' }
    }

    const escalated = trackHitsAndCheckEscape(state, blocking, sessionId, projectDir, homeDir)
    if (escalated) {
      // 第 2 次连续命中同规则：触发防死循环逃生舱（转人工确认 ask + 引导汇报用户）
      const reason = formatEscapeHatchMessage(blocking)
      return options.claudeStyle
        ? { decision: 'ask', reason }
        : { decision: 'ask', reason }
    }

    const reason = formatDualOptionGuidance(blocking, 'PreToolUse')
    return options.claudeStyle
      ? { decision: 'block', reason }
      : { decision: 'deny', reason }
  }

  if (event === 'PostToolUse') {
    const findings = evaluateIncrementalDiff(projectDir, { homeDir })
    if (findings.length > 0) {
      state.lastWarnings = findings.slice(0, 5).map(f => `[${f.ruleId}] ${f.file ?? ''}:${f.line ?? ''} ${f.message}`)
      writeSessionRuleState(sessionId, state, homeDir)
    }
    return {}
  }

  if (event === 'PreInvocation') {
    if (state.lastWarnings.length === 0) return {}
    const msg = `[SCALE 规范预检提醒] 最近改动命中以下问题，请自检优化或向用户确认：\n- ${state.lastWarnings.join('\n- ')}`
    state.lastWarnings = []
    writeSessionRuleState(sessionId, state, homeDir)
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: msg,
          },
        },
      ],
    }
  }

  // Stop 事件：运行完整增量 diff 门禁
  const findings = evaluateIncrementalDiff(projectDir, { homeDir })
  const blocking = findings.filter(f => f.severity === 'block')
  if (blocking.length === 0) {
    resetConsecutiveHits(state, sessionId, homeDir)
    return {}
  }

  const escalated = trackHitsAndCheckEscape(state, blocking, sessionId, projectDir, homeDir)
  if (escalated || payload.continuationActive) {
    // 已经因该规则连续拦截第 2 次：放行 Stop 防止无限死循环，并写入 lastWarnings + 观察日志
    // 注意：如果在第 1 次 Stop 被强制 continue 后的下一轮依旧不通过，不再继续锁死
    if (escalated) {
      resetConsecutiveHits(state, sessionId, homeDir)
      return {}
    }
  }

  const reason = formatDualOptionGuidance(blocking, 'Stop')
  return options.claudeStyle
    ? { decision: 'block', reason }
    : { decision: 'continue', reason }
}

function trackHitsAndCheckEscape(
  state: SessionRuleState,
  blocking: CraftsmanshipFinding[],
  sessionId: string,
  projectDir: string,
  homeDir: string,
): boolean {
  let escalated = false
  for (const f of blocking) {
    const next = (state.consecutiveHits[f.ruleId] ?? 0) + 1
    state.consecutiveHits[f.ruleId] = next
    if (next >= 2) {
      escalated = true
      if (!state.escalatedRules.includes(f.ruleId)) {
        state.escalatedRules.push(f.ruleId)
      }
      recordStandardObservation({
        ruleId: f.ruleId,
        category: 'craftsmanship',
        sessionId,
        projectDir,
        summary: f.message,
        evidenceRef: f.file ? `${f.file}:${f.line ?? 1}` : undefined,
      }, { homeDir })
    }
  }
  writeSessionRuleState(sessionId, state, homeDir)
  return escalated
}

function resetConsecutiveHits(state: SessionRuleState, sessionId: string, homeDir: string): void {
  if (Object.keys(state.consecutiveHits).length === 0 && state.lastWarnings.length === 0) return
  state.consecutiveHits = {}
  state.lastWarnings = []
  writeSessionRuleState(sessionId, state, homeDir)
}

function formatDualOptionGuidance(findings: CraftsmanshipFinding[], stage: string): string {
  const items = findings.slice(0, 5).map((f, idx) => {
    const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '当前改动'
    return `${idx + 1}. [${f.ruleId}] ${loc} — ${f.message}\n   - 方案 A（推荐 · 自行优化）：${f.optionA}\n   - 方案 B（向用户确认）：${f.optionB}`
  })
  return `[SCALE ${stage} 规范拦截] 检测到 ${findings.length} 项不合规改动，请立即处理：\n${items.join('\n')}\n（注：同一规则连续触发 2 次将自动停止重试，改为要求你直接向用户汇报方案选择）`
}

function formatEscapeHatchMessage(findings: CraftsmanshipFinding[]): string {
  const names = findings.map(f => `[${f.ruleId}] ${f.message}`).join('；')
  return `[SCALE 防死循环逃生舱] 规范 (${names}) 已连续触发 2 次。请停止自动重试，如实向用户说明该规范冲突与可选方案（或由用户确认放行）。`
}

function extractWriteTargets(
  args: Record<string, unknown>,
  projectDir: string,
): Array<{ path: string; content: string }> {
  const out: Array<{ path: string; content: string }> = []
  const singlePath = String(args.TargetFile ?? args.Path ?? args.file_path ?? args.path ?? '')
  const singleContent = String(
    args.CodeContent ?? args.Content ?? args.Replacement ?? args.content ?? args.new_string ?? '',
  )
  if (singlePath) {
    out.push({ path: resolve(projectDir, singlePath), content: singleContent })
  }
  if (Array.isArray(args.edits)) {
    for (const edit of args.edits) {
      if (!edit || typeof edit !== 'object') continue
      const rec = edit as Record<string, unknown>
      const p = String(rec.path ?? '')
      if (!p) continue
      const parts: string[] = []
      if (typeof rec.create === 'string') parts.push(rec.create)
      if (Array.isArray(rec.hunks)) {
        for (const h of rec.hunks) {
          if (h && typeof h === 'object' && typeof (h as Record<string, unknown>).replacement === 'string') {
            parts.push(String((h as Record<string, unknown>).replacement))
          }
        }
      }
      out.push({ path: resolve(projectDir, p), content: parts.join('\n') })
    }
  }
  return out
}

function isScratchPath(absPath: string): boolean {
  const normalized = absPath.replace(/\\/g, '/').toLowerCase()
  return normalized.includes('/scratch/') || normalized.includes('/.gemini/antigravity/brain/')
}

function hasAllowAnnotation(text: string, ruleId: string): boolean {
  return text.includes(`scale-allow:${ruleId}`)
}

function applyCustomRegexRules(
  relPath: string,
  content: string,
  customRules: CustomRuleEntry[],
  push: (f: CraftsmanshipFinding) => void,
): void {
  for (const rule of customRules) {
    if (!rule.enabled || !rule.pattern || rule.severity === 'off') continue
    if (hasAllowAnnotation(content, rule.id)) continue
    try {
      const re = new RegExp(rule.pattern, 'm')
      if (re.test(content)) {
        push({
          ruleId: rule.id,
          severity: rule.severity,
          file: relPath,
          message: `命中自定义规范「${rule.title}」`,
          optionA: rule.guidance,
          optionB: `向用户确认是否豁免自定义规则 [${rule.id}]（或使用 scale standards disable ${rule.id}）。`,
        })
      }
    } catch {
      // ignore invalid user regex gracefully
    }
  }
}

function checkFunctionMetricsInDiff(
  relPath: string,
  ext: string,
  fileLines: string[],
  addedLineSet: Set<number>,
  push: (f: CraftsmanshipFinding) => void,
): void {
  const fnStartRe = ext === '.java'
    ? /^\s*(?:public|private|protected)\s+(?:static\s+)?[\w<>[\],\s]+\s+(\w+)\s*\([^;]*\)\s*\{/
    : /^\s*(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{/

  for (let i = 0; i < fileLines.length; i += 1) {
    const lineNo = i + 1
    if (!addedLineSet.has(lineNo)) continue
    const match = fnStartRe.exec(fileLines[i])
    if (!match) continue
    const fnName = match[1]
    if (hasAllowAnnotation(fileLines[Math.max(0, i - 1)] ?? '', 'code-function-complexity')) continue

    let depth = 0
    let maxDepth = 0
    let endIdx = i
    let started = false
    for (let j = i; j < Math.min(fileLines.length, i + 250); j += 1) {
      for (const ch of fileLines[j]) {
        if (ch === '{') {
          depth += 1
          started = true
          if (depth > maxDepth) maxDepth = depth
        } else if (ch === '}') {
          depth -= 1
        }
      }
      endIdx = j
      if (started && depth <= 0) break
    }
    const fnLen = endIdx - i + 1
    if (fnLen > 80 || maxDepth > 4) {
      push({
        ruleId: 'code-function-complexity',
        severity: 'block',
        file: relPath,
        line: lineNo,
        message: `新增/修改函数 ${fnName}() 长度 ${fnLen} 行、最大花括号深度 ${maxDepth}（建议 ≤80 行、≤3 层嵌套）`,
        optionA: '按单一职责拆分为私有辅助函数，并用卫语句提前返回降低嵌套。',
        optionB: '若为状态表或无法拆分，请在函数上方说明原因或向用户汇报。',
      })
    }
  }
}

function checkMissingDocCommentsInDiff(
  relPath: string,
  ext: string,
  fileLines: string[],
  addedLineSet: Set<number>,
  push: (f: CraftsmanshipFinding) => void,
): void {
  if (ext !== '.java' && ext !== '.ts' && ext !== '.js') return
  const declRe = ext === '.java'
    ? /^\s*public\s+(?!class\b|interface\b|enum\b)(?:static\s+)?[\w<>[\],\s]+\s+(\w+)\s*\(/
    : /^\s*export\s+(?:async\s+)?function\s+(\w+)\s*\(/

  for (let i = 0; i < fileLines.length; i += 1) {
    const lineNo = i + 1
    if (!addedLineSet.has(lineNo)) continue
    const match = declRe.exec(fileLines[i])
    if (!match) continue
    const prevChunk = fileLines.slice(Math.max(0, i - 4), i).join('\n')
    if (prevChunk.includes('*/') || prevChunk.includes('@Override') || hasAllowAnnotation(prevChunk, 'code-missing-doc-comment')) {
      continue
    }
    push({
      ruleId: 'code-missing-doc-comment',
      severity: 'block',
      file: relPath,
      line: lineNo,
      message: `新增公共方法/导出函数 ${match[1]}() 缺少中文 Javadoc/JSDoc 注释`,
      optionA: '补充简明中文注释，说明用途、核心参数与「为什么」/业务口径。',
      optionB: '如属于无需注释的内部测试文件，请向用户说明或标注 scale-allow:code-missing-doc-comment。',
    })
  }
}

function dedupeFindings(list: CraftsmanshipFinding[]): CraftsmanshipFinding[] {
  const seen = new Set<string>()
  const out: CraftsmanshipFinding[] = []
  for (const item of list) {
    const key = `${item.ruleId}:${item.file ?? ''}:${item.line ?? 0}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function sanitizeSessionId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'default'
}

function readSessionRuleState(sessionId: string, homeDir: string): SessionRuleState {
  const dir = join(homeDir, '.scale', 'hook-state')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${sessionId}.json`)
  if (!existsSync(path)) {
    return { consecutiveHits: {}, escalatedRules: [], lastWarnings: [], updatedAt: new Date().toISOString() }
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<SessionRuleState>
    return {
      consecutiveHits: parsed.consecutiveHits ?? {},
      escalatedRules: Array.isArray(parsed.escalatedRules) ? parsed.escalatedRules : [],
      lastWarnings: Array.isArray(parsed.lastWarnings) ? parsed.lastWarnings : [],
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    }
  } catch {
    return { consecutiveHits: {}, escalatedRules: [], lastWarnings: [], updatedAt: new Date().toISOString() }
  }
}

function writeSessionRuleState(sessionId: string, state: SessionRuleState, homeDir: string): void {
  const dir = join(homeDir, '.scale', 'hook-state')
  mkdirSync(dir, { recursive: true })
  state.updatedAt = new Date().toISOString()
  writeFileSync(join(dir, `${sessionId}.json`), JSON.stringify(state, null, 2), 'utf-8')
}
