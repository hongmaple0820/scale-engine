// dsh-scale client half (T3) — Web (React) client plugin.
//
// Route decision (plan R6/U4, resolved): lightweight React components via the
// client `React` global and `styles.insert` — no JSX transform, no Vue
// mounting bridge, no DSH-internal module imports. Everything renders from
// data already in the conversation (tool call args + results); the client
// never touches the filesystem (plan §6 T3 acceptance).
//
// This module must stay free of node-only imports: it loads in the browser.

/**
 * The 41 MCP tools dsh-scale exposes under mcp__scale__: 26 core tools
 * (28 minus the narrowed shell pair, including scale_open_dashboard) plus all
 * 15 media tools. Keep this list aligned with src/media/mcpTools.ts.
 */
const SCALE_MCP_TOOLS = [
  'scale_create', 'scale_transition', 'scale_list', 'scale_show', 'scale_available_actions',
  'scale_context', 'scale_stats', 'scale_detect_changes', 'scale_review_context',
  'scale_code_intelligence_status', 'task_create', 'task_start', 'task_status',
  'task_checkpoint', 'task_resume', 'complete_task', 'capability_list', 'capability_map',
  'bridge_register', 'bridge_heartbeat', 'delegation_delegate', 'delegation_review',
  'cortex_promotion_propose', 'cortex_promotion_hit', 'cortex_promotion_approve',
  'scale_open_dashboard',
  'media_list_providers', 'media_validate_storyboard', 'media_create_task',
  'media_run_task', 'media_wait_task', 'media_estimate_cost',
  'media_render_storyboard', 'media_generate_image', 'media_get_task',
  'media_list_tasks', 'media_cancel_task', 'media_retry_task',
  'media_recover_tasks', 'media_get_evidence', 'media_list_approvals',
] as const

const CSS = `
.dsh-scale-card{border:1px solid var(--dsh-border,#e2e2e2);border-radius:8px;padding:8px 10px;margin:4px 0;font-size:12px;font-family:var(--dsh-mono,ui-monospace,monospace)}
.dsh-scale-card-head{display:flex;gap:6px;align-items:baseline;margin-bottom:4px}
.dsh-scale-card-badge{background:#1f6feb;color:#fff;border-radius:4px;padding:1px 5px;font-size:10px;font-weight:600;letter-spacing:.03em}
.dsh-scale-card-badge-media{background:#8250df}
.dsh-scale-card-name{font-weight:600}
.dsh-scale-card-status{border-radius:4px;padding:1px 5px;font-size:10px;font-weight:600}
.dsh-scale-card-status-running{background:#fff8c5;color:#5b4b00}
.dsh-scale-card-status-succeeded{background:#dafbe1;color:#116329}
.dsh-scale-card-status-failed{background:#ffebe9;color:#82071e}
.dsh-scale-card-status-cancelled{background:#eff1f3;color:#57606a}
.dsh-scale-card-args{color:var(--dsh-muted,#666);white-space:pre-wrap;word-break:break-all;max-height:6.5em;overflow:hidden}
.dsh-scale-card-result{margin-top:4px;color:var(--dsh-text,#222);white-space:pre-wrap;word-break:break-all;max-height:10em;overflow:hidden;border-top:1px dashed var(--dsh-border,#ddd);padding-top:4px}
.dsh-scale-card-media{margin-top:4px;border-top:1px dashed var(--dsh-border,#ddd);padding-top:4px}
.dsh-scale-card-media-row{display:flex;gap:6px;align-items:baseline}
.dsh-scale-card-media-path{color:var(--dsh-text,#222);word-break:break-all}
.dsh-scale-card-link{display:inline-block;margin-top:4px;color:#0969da;font-weight:600;text-decoration:underline;word-break:break-all}
.dsh-scale-shell{display:inline-flex;align-items:center;gap:6px}
.dsh-scale-shell-btn{border:1px solid var(--dsh-border,#d0d7de);background:var(--dsh-card,#fff);color:var(--dsh-text,#222);border-radius:6px;padding:3px 8px;font-size:12px;font-weight:600;cursor:pointer}
.dsh-scale-shell-modal{position:fixed;inset:24px;z-index:9999;background:#fff;border:1px solid #d0d7de;border-radius:10px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.22)}
.dsh-scale-shell-head{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-bottom:1px solid #e2e2e2;font-size:12px;font-weight:600}
.dsh-scale-shell-frame{border:0;width:100%;flex:1}
`

const DEFAULT_DASHBOARD_URL = 'http://127.0.0.1:3210/#agents'
let lastKnownDashboardUrl = DEFAULT_DASHBOARD_URL

/** 极薄 Cordis 壳尝试挂载的宿主插槽（按防御式降级注册，未声明的槽位静默跳过）。 */
export const DASHBOARD_SHELL_SLOTS = [
  'conversation.session.header.actions',
  'sidebar.panellist',
] as const

/** Defensive React access — the client exposes React (createElement / optional useState) as a global (plan §2.8). */
function react(): {
  createElement: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => unknown
  useState?: <T>(initial: T) => [T, (next: T) => void]
} | undefined {
  return (globalThis as { React?: unknown }).React as ReturnType<typeof react>
}

function preview(value: unknown, cap = 600): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.slice(0, cap)
  try {
    return JSON.stringify(value, null, 1).slice(0, cap)
  } catch {
    return '[unserializable]'
  }
}

/** Extract the raw tool name from mcp__scale__<name>. */
function shortName(wireName: string): string {
  return wireName.startsWith('mcp__scale__') ? wireName.slice('mcp__scale__'.length) : wireName
}

/** Media tool names whose cards get the structured status/output view (plan M5). */
const MEDIA_TOOLS = new Set([
  'media_create_task', 'media_run_task', 'media_wait_task', 'media_get_task',
  'media_list_tasks', 'media_cancel_task', 'media_retry_task', 'media_recover_tasks',
  'media_estimate_cost', 'media_generate_image', 'media_render_storyboard',
  'media_list_providers', 'media_list_approvals',
])

/** Media job statuses → CSS modifier (anything else renders without a chip). */
const STATUS_CLASS: Record<string, string> = {
  running: 'dsh-scale-card-status-running',
  packaging: 'dsh-scale-card-status-running',
  created: 'dsh-scale-card-status-running',
  validated: 'dsh-scale-card-status-running',
  succeeded: 'dsh-scale-card-status-succeeded',
  failed: 'dsh-scale-card-status-failed',
  failed_validation: 'dsh-scale-card-status-failed',
  interrupted: 'dsh-scale-card-status-failed',
  cancelled: 'dsh-scale-card-status-cancelled',
  awaiting_approval: 'dsh-scale-card-status-cancelled',
}

const MEDIA_STATUS_LABEL: Record<string, string> = {
  created: 'created',
  validated: 'validated',
  awaiting_approval: 'awaiting approval',
  running: 'running…',
  packaging: 'packaging…',
  succeeded: 'done',
  failed: 'failed',
  failed_validation: 'invalid input',
  interrupted: 'interrupted',
  cancelled: 'cancelled',
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

/** Tool results arrive as JSON strings — parse defensively, keep raw on failure. */
function parseResult(value: unknown): Record<string, unknown> | undefined {
  const direct = asRecord(value)
  if (direct) return direct
  if (typeof value !== 'string') return undefined
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return undefined
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

interface MediaCardInfo {
  taskId?: string
  status?: string
  jobType?: string
  error?: string
  outputs: string[]
}

/**
 * Pull taskId/status/outputs out of a media tool's args + result. Accepted
 * shapes (all real handleMediaToolCall payloads, plus the raw snapshot):
 *   flat summary   — {taskId,type,status,outputs[]} (create/get/cancel/retry/run)
 *   wait envelope  — {done, job:{...}}              (wait_task)
 *   list envelope  — {tasks:[...]}                  (list_tasks: latest wins)
 *   raw snapshot   — {id,type,status,...}
 */
function mediaInfo(tool: string, props: Record<string, unknown>): MediaCardInfo {
  const args = asRecord(props.arguments ?? props.args ?? props.input)
  const result = parseResult(props.result ?? props.content ?? props.output)
  const candidates: Array<Record<string, unknown> | undefined> = [
    asRecord(result?.task),
    asRecord(result?.job),
    ...collectTasks(result),
    result,
  ]
  const payload = candidates.find(entry => entry && (entry.taskId || entry.id || entry.status)) as
    | Record<string, unknown>
    | undefined
  const info: MediaCardInfo = { outputs: [] }

  info.taskId = asString(payload?.taskId) ?? asString(payload?.id) ?? asString(args?.taskId)
  info.status = asString(payload?.status)
  info.jobType = asString(payload?.type)
  if (payload?.error && typeof payload.error === 'object' && !Array.isArray(payload.error)) {
    const err = payload.error as Record<string, unknown>
    info.error = asString(err.code) ?? asString(err.message)
  }
  const outputs = payload?.outputs
  if (Array.isArray(outputs)) {
    for (const output of outputs) {
      const record = asRecord(output)
      const path = asString(record?.path)
      if (path) info.outputs.push(path)
    }
  }
  if (!info.taskId && !info.status && info.outputs.length === 0) return info
  return info
}

function collectTasks(result: Record<string, unknown> | undefined): Array<Record<string, unknown>> {
  const tasks = result?.tasks
  if (!Array.isArray(tasks) || tasks.length === 0) return []
  const records = tasks.filter((entry): entry is Record<string, unknown> => Boolean(asRecord(entry)))
  // A list payload shows the LATEST task: `media_list_tasks` returns newest
  // first, so the first record wins. Reordering here keeps mediaInfo's
  // first-match `find` semantics.
  return [records[0]]
}

/**
 * Toolview card for mcp__scale__* calls. Props are consumed defensively:
 * the exact third-party card payload shape is not part of a stable public
 * contract, so every field is optional and rendering degrades to the name.
 * Media tools additionally get a structured strip: taskId + status + output
 * paths (plan M5: 卡片显示 taskId + 状态 + 产物路径；不阻塞对话).
 */
function ScaleToolCard(props: Record<string, unknown>): unknown {
  const R = react()
  if (!R) return null

  const wireName = typeof props.tool === 'string' ? props.tool
    : typeof props.name === 'string' ? props.name
      : 'mcp__scale__?'
  const tool = shortName(wireName)
  const isMedia = MEDIA_TOOLS.has(tool)
  const argsText = preview(props.arguments ?? props.args ?? props.input)
  const resultText = isMedia ? '' : preview(props.result ?? props.content ?? props.output)

  const children: unknown[] = [
    R.createElement('span', { className: isMedia ? 'dsh-scale-card-badge dsh-scale-card-badge-media' : 'dsh-scale-card-badge' }, 'SCALE'),
    R.createElement('span', { className: 'dsh-scale-card-name' }, tool),
  ]
  if (props.phase === 'preparing' || props.isRunning === true) {
    children.push(R.createElement('span', { className: 'dsh-scale-card-name' }, '· running'))
  }

  const body: unknown[] = [R.createElement('div', { className: 'dsh-scale-card-head' }, ...children)]
  if (argsText) body.push(R.createElement('div', { className: 'dsh-scale-card-args' }, argsText))

  if (isMedia) {
    const info = mediaInfo(tool, props)
    const mediaRows: unknown[] = []
    if (info.taskId) {
      mediaRows.push(R.createElement('div', { className: 'dsh-scale-card-media-row' },
        R.createElement('span', { className: 'dsh-scale-card-name' }, info.taskId)))
    }
    if (info.status) {
      const statusClass = STATUS_CLASS[info.status] ?? 'dsh-scale-card-status'
      const label = MEDIA_STATUS_LABEL[info.status] ?? info.status
      mediaRows.push(R.createElement('span', { className: `dsh-scale-card-status ${statusClass}` }, label))
    }
    if (info.jobType) mediaRows.push(R.createElement('span', { className: 'dsh-scale-card-args' }, info.jobType))
    if (mediaRows.length > 0) {
      body.push(R.createElement('div', { className: 'dsh-scale-card-media' }, ...mediaRows))
    }
    if (info.outputs.length > 0) {
      body.push(R.createElement('div', { className: 'dsh-scale-card-media' },
        ...info.outputs.map(path =>
          R.createElement('div', { className: 'dsh-scale-card-media-row' },
            R.createElement('span', { className: 'dsh-scale-card-media-path' }, path)))))
    }
    if (info.error) {
      body.push(R.createElement('div', { className: 'dsh-scale-card-result' }, info.error))
    }
    // Unparseable result (error text, unexpected shape) — surface it raw so a
    // failure is never swallowed by the structured strip.
    const rawResult = preview(props.result ?? props.content ?? props.output)
    if (!parseResult(props.result ?? props.content ?? props.output) && rawResult) {
      body.push(R.createElement('div', { className: 'dsh-scale-card-result' }, rawResult))
    }
  } else if (tool === 'scale_open_dashboard') {
    const parsed = parseResult(props.result ?? props.content ?? props.output)
    const rawUrl = asString(parsed?.url)
    const dashboardUrl = rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : undefined
    const status = asString(parsed?.serviceStatus)
    if (dashboardUrl) {
      lastKnownDashboardUrl = dashboardUrl
      const strip: unknown[] = []
      if (status) {
        strip.push(R.createElement('span', { className: 'dsh-scale-card-status dsh-scale-card-status-succeeded' }, status))
      }
      strip.push(R.createElement('a', {
        className: 'dsh-scale-card-link',
        href: dashboardUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
      }, '打开 SCALE Dashboard'))
      body.push(R.createElement('div', { className: 'dsh-scale-card-media-row' }, ...strip))
      body.push(R.createElement('div', { className: 'dsh-scale-card-args' }, dashboardUrl))
    } else if (resultText) {
      body.push(R.createElement('div', { className: 'dsh-scale-card-result' }, resultText))
    }
  } else {
    if (resultText) body.push(R.createElement('div', { className: 'dsh-scale-card-result' }, resultText))
  }

  return R.createElement('div', { className: 'dsh-scale-card', 'data-tool': wireName }, ...body)
}

/** 极薄 Cordis 壳入口组件：支持一键浮层 iframe 预览与新标签页跳转，无 useState 时自动降级为纯链接。 */
export function ScaleDashboardShellAction(): unknown {
  const R = react()
  if (!R) return null
  const url = lastKnownDashboardUrl
  if (typeof R.useState !== 'function') {
    return R.createElement(
      'div',
      { className: 'dsh-scale-shell', 'data-scale-shell': 'link' },
      R.createElement('a', {
        className: 'dsh-scale-card-link',
        href: url,
        target: '_blank',
        rel: 'noopener noreferrer',
      }, 'SCALE Dashboard'),
    )
  }

  const [open, setOpen] = R.useState(false)
  const nodes: unknown[] = [
    R.createElement('button', {
      type: 'button',
      className: 'dsh-scale-shell-btn',
      onClick: () => setOpen(!open),
    }, 'SCALE Dashboard'),
    R.createElement('a', {
      className: 'dsh-scale-card-link',
      href: url,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: '在浏览器新标签页打开完整控制台',
    }, '↗'),
  ]

  if (open) {
    nodes.push(
      R.createElement(
        'div',
        { className: 'dsh-scale-shell-modal', role: 'dialog', 'aria-label': 'SCALE Governance Dashboard' },
        R.createElement(
          'div',
          { className: 'dsh-scale-shell-head' },
          R.createElement('span', null, 'SCALE Governance Dashboard'),
          R.createElement(
            'div',
            { className: 'dsh-scale-shell' },
            R.createElement('a', {
              className: 'dsh-scale-card-link',
              href: url,
              target: '_blank',
              rel: 'noopener noreferrer',
            }, '新标签页打开'),
            R.createElement('button', {
              type: 'button',
              className: 'dsh-scale-shell-btn',
              onClick: () => setOpen(false),
            }, '×'),
          ),
        ),
        R.createElement('iframe', { className: 'dsh-scale-shell-frame', src: url }),
      ),
    )
  }

  return R.createElement('div', { className: 'dsh-scale-shell', 'data-scale-shell': 'drawer' }, ...nodes)
}

function collectDisposer(registered: unknown, disposers: Array<() => void>): void {
  if (typeof registered === 'function') disposers.push(registered as () => void)
  else if (registered && typeof (registered as { dispose?: () => void }).dispose === 'function') {
    disposers.push(() => (registered as { dispose: () => void }).dispose())
  }
}

export const inject = ['slots']

export function apply(ctx: {
  slots?: {
    inject?: (slot: string, fn: () => unknown) => void
    register?: (meta: { name: string; key: string }, component: unknown) => unknown
  }
  effect?: (fn: () => (() => void) | void) => void
}): void {
  // Client-scoped CSS, inserted once (styles.insert is a client global).
  const styles = (globalThis as { styles?: { insert: (css: string) => void } }).styles
  try {
    styles?.insert(CSS)
  } catch {
    // styling is best-effort; the card still renders unstyled
  }

  const slots = ctx.slots
  if (!slots?.register) return

  const disposers: Array<() => void> = []
  for (const tool of SCALE_MCP_TOOLS) {
    const wireName = `mcp__scale__${tool}`
    try {
      collectDisposer(slots.register({ name: 'tool.call.toolview', key: wireName }, ScaleToolCard), disposers)
    } catch {
      // duplicate key (reload) — skip, keep the rest
    }
  }

  // 极薄 Cordis 壳：按降级顺序尝试挂入顶栏/侧栏插槽，宿未声明对应槽位时静默跳过，绝不阻塞插件激活。
  for (const slotName of DASHBOARD_SHELL_SLOTS) {
    try {
      collectDisposer(
        slots.register({ name: slotName, key: 'scale-dashboard-shell' }, ScaleDashboardShellAction),
        disposers,
      )
    } catch {
      // undeclared slot in current DSH host build — keep toolview cards and /scale-dashboard working
    }
  }

  ctx.effect?.(() => () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // best-effort teardown
      }
    }
  })
}
