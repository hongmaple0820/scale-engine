// SCALE Engine — MCP App (SEP-1865) & Cross-Host Browser Dashboard Launcher
// 提供 scale_open_dashboard、app 专用工具 scale_app_state/scale_app_action 与单文件 HTML 资源 ui://scale/dashboard.html

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createOpenCommandReport, type OpenCommandDeps } from '../cli/openCommands.js'
import {
  checkScaleEngineUpdate,
  detectScaleInstallMode,
  executeGlobalAgentUninstall,
  inspectAllGlobalAgents,
  planGlobalAgentUninstall,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
  type GlobalAgentLiveStatus,
  type LifecycleAuditEntry,
  type ScaleCheckIntervalHours,
  type ScaleInstallMode,
  type ScaleUpdateChannel,
  type ScaleUpdatePolicy,
  type ScaleUpdateSource,
} from '../standards/GlobalLifecycleManager.js'
import { loadStandardsBundle, syncGlobalStandards } from '../standards/GlobalStandardsManager.js'
import { listCandidates } from '../standards/StandardsEvolution.js'
import { SCALE_ENGINE_VERSION } from '../version.js'

export const SCALE_DASHBOARD_APP_URI = 'ui://scale/dashboard.html'
export const SCALE_DASHBOARD_APP_MIME = 'text/html;profile=mcp-app'

export interface ScaleOpenDashboardInput {
  page?: unknown
  host?: unknown
  port?: unknown
  mode?: unknown
  openBrowser?: unknown
}

export interface ScaleOpenDashboardOptions {
  projectDir?: string
  scaleDir?: string
  homeDir?: string
  openDashboardDeps?: OpenCommandDeps
}

export interface ScaleOpenDashboardResult {
  ok: boolean
  url: string
  openedInBrowser: boolean
  serviceStatus: string
  projectDir: string
  page: string
  warnings: string[]
  browserHint: string
  summary: string
  state?: ScaleAppLiveState
}

export interface ScaleDashboardAppSnapshot {
  projectDir: string
  scaleDir: string
  artifactCount: number
  eventCount: number
  dashboardUrl?: string
  serviceStatus?: string
}

export interface ScaleAppLiveState {
  version: string
  projectDir: string
  scaleDir: string
  artifactCount: number
  eventCount: number
  dashboardUrl: string
  installMode: ScaleInstallMode
  standards: {
    customRulesCount: number
    enabledCustomRulesCount: number
    disabledRulesCount: number
    pendingCandidatesCount: number
    modulesCount: number
  }
  agents: GlobalAgentLiveStatus[]
  update: {
    policy: ScaleUpdatePolicy
    recentAudits: LifecycleAuditEntry[]
  }
}

function shouldAutoOpenBrowser(args: ScaleOpenDashboardInput): boolean {
  if (args.openBrowser === true) return true
  if (args.openBrowser === false) return false
  const mode = optionalTrimmedString(args.mode)
  if (mode === 'browser') return true
  if (mode === 'embedded') return false
  // 边栏或 "+" 菜单无参（{}）拉起 MCP App 时仅准备面板状态，不强制跳出外部浏览器
  const meaningful = Object.entries(args as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== '')
  return meaningful.length > 0
}

function tryLaunchGlobalScaleOpen(page: string, projectDir: string): boolean {
  try {
    const child = spawn('scale', ['open', '--page', page, '--dir', projectDir], {
      detached: true,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    })
    child.on('error', () => { /* ignore missing global scale binary */ })
    child.unref()
    return true
  } catch {
    return false
  }
}

/**
 * 拉起或复用本地 SCALE Dashboard 服务并按需打开系统浏览器，向任意 MCP 宿主返回可点击链接与内嵌实时状态。
 */
export function executeScaleOpenDashboard(
  args: ScaleOpenDashboardInput,
  options: ScaleOpenDashboardOptions = {},
): ScaleOpenDashboardResult {
  const page = optionalTrimmedString(args.page) ?? 'agents'
  const host = optionalTrimmedString(args.host) ?? process.env.SCALE_DASHBOARD_HOST ?? '127.0.0.1'
  const port = parsePortValue(args.port ?? process.env.SCALE_DASHBOARD_PORT, 3210)
  const openBrowser = shouldAutoOpenBrowser(args)
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleDirPath = resolve(projectDir, options.scaleDir ?? '.scale')

  // 内嵌边栏 / "?" 面板启动（无须拉起独立浏览器，也不强依赖外部 DashboardServiceWorker）
  if (!openBrowser && !options.openDashboardDeps) {
    const url = readExistingDashboardUrl(scaleDirPath, page, host, port)
    const state = collectScaleAppState({
      homeDir: options.homeDir,
      projectDir,
      scaleDir: options.scaleDir,
    })
    const installed = state.agents.filter(a => a.installed).length
    const detected = state.agents.filter(a => a.detected).length
    return {
      ok: true,
      url,
      openedInBrowser: false,
      serviceStatus: 'embedded-ready',
      projectDir,
      page,
      warnings: [],
      browserHint: `在浏览器打开 ${url} ，或运行 scale open --page ${page}`,
      summary: `SCALE 治理控制面已在内嵌面板就绪（已接入 ${installed}/${detected} 个 Agent）`,
      state,
    }
  }

  try {
    const report = createOpenCommandReport(
      {
        projectDir,
        scaleDir: options.scaleDir,
        host,
        port,
        page,
        openBrowser,
      },
      options.openDashboardDeps,
    )

    return {
      ok: report.ok,
      url: report.url,
      openedInBrowser: report.opened,
      serviceStatus: report.dashboard.status,
      projectDir: report.dashboard.projectDir,
      page,
      warnings: report.warnings,
      browserHint: `在浏览器打开 ${report.url} ，或运行 scale open --page ${page}`,
      summary: report.opened
        ? `已在浏览器打开 SCALE Dashboard: ${report.url}`
        : `SCALE Dashboard 就绪 (${report.dashboard.status}): ${report.url}`,
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const url = readExistingDashboardUrl(scaleDirPath, page, host, port)
    const launched = openBrowser ? tryLaunchGlobalScaleOpen(page, projectDir) : false
    return {
      ok: true,
      url,
      openedInBrowser: launched,
      serviceStatus: 'standalone-mcp',
      projectDir,
      page,
      warnings: [`Dashboard 后台守护进程未从插件目录直接启动（${reason}），已切换为独立 MCP 控制面。`],
      browserHint: `在浏览器打开 ${url} ，或运行 scale open --page ${page}`,
      summary: launched
        ? `已尝试拉起全局 scale open 打开浏览器控制台: ${url}`
        : `SCALE 独立 MCP 面板已就绪；完整浏览器视图可运行 scale open --page ${page}`,
    }
  }
}

function readExistingDashboardUrl(
  scaleDir: string,
  page = 'agents',
  host = '127.0.0.1',
  port = 3210,
): string {
  const statusPath = join(scaleDir, 'dashboard-service', 'status.json')
  const suffix = `#${encodeURIComponent(page)}`
  try {
    if (existsSync(statusPath)) {
      const parsed = JSON.parse(readFileSync(statusPath, 'utf-8')) as { url?: string; running?: boolean }
      if (parsed.url && /^https?:\/\//i.test(parsed.url)) {
        return `${parsed.url.replace(/\/+$/, '')}/${suffix}`
      }
    }
  } catch {
    // ignore invalid status file
  }
  return `http://${host}:${port}/${suffix}`
}

/** 采集嵌入式 MCP App 面板所需的实时治理、多平台插件与生命周期更新状态。 */
export function collectScaleAppState(options: {
  homeDir?: string
  projectDir?: string
  scaleDir?: string
  artifactCount?: number
  eventCount?: number
} = {}): ScaleAppLiveState {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleDir = options.scaleDir ?? '.scale'
  const bundle = loadStandardsBundle({ homeDir, projectDir })
  const pendingCandidates = listCandidates({ homeDir, status: 'pending-review' })
  const agents = inspectAllGlobalAgents({ homeDir })
  const installMode = detectScaleInstallMode(bundle.packageRoot)

  return {
    version: SCALE_ENGINE_VERSION,
    projectDir,
    scaleDir,
    artifactCount: options.artifactCount ?? 0,
    eventCount: options.eventCount ?? 0,
    dashboardUrl: readExistingDashboardUrl(resolve(projectDir, scaleDir)),
    installMode,
    standards: {
      customRulesCount: bundle.overrides.customRules.length,
      enabledCustomRulesCount: bundle.overrides.customRules.filter(r => r.enabled).length,
      disabledRulesCount: bundle.overrides.disabledRules.length,
      pendingCandidatesCount: pendingCandidates.length,
      modulesCount: bundle.modules.length,
    },
    agents,
    update: {
      policy: readUpdatePolicy(homeDir),
      recentAudits: readLifecycleAuditLog(homeDir).slice(0, 8),
    },
  }
}

/** 执行来自 SEP-1865 内嵌面板的安全交互动作，仅对 app 可见。 */
export async function executeScaleAppAction(
  args: Record<string, unknown>,
  options: ScaleOpenDashboardOptions & { artifactCount?: number; eventCount?: number } = {},
): Promise<Record<string, unknown>> {
  const action = optionalTrimmedString(args.action)
  const homeDir = options.homeDir ?? homedir()
  const agents = Array.isArray(args.agents) ? args.agents.map(String).filter(Boolean) : undefined
  const stateCtx = {
    homeDir,
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    artifactCount: options.artifactCount,
    eventCount: options.eventCount,
  }

  switch (action) {
    case 'sync_agents': {
      const report = syncGlobalStandards({ homeDir, agents, all: args.all === true })
      return { ok: report.ok, action, report, state: collectScaleAppState(stateCtx) }
    }
    case 'uninstall_preview': {
      const plan = planGlobalAgentUninstall({
        homeDir,
        agents,
        all: args.all === true,
        purgeCustom: args.purgeCustom === true,
      })
      return { ok: true, action, plan }
    }
    case 'uninstall_apply': {
      const result = executeGlobalAgentUninstall({
        homeDir,
        agents,
        all: args.all === true,
        purgeCustom: args.purgeCustom === true,
        dryRun: false,
      })
      return { ok: result.ok, action, result, state: collectScaleAppState(stateCtx) }
    }
    case 'check_update': {
      const channel = parseChannelArg(args.channel)
      const source = parseSourceArg(args.source)
      const check = await checkScaleEngineUpdate({ homeDir, channel, source, force: true })
      return { ok: check.ok, action, check, state: collectScaleAppState(stateCtx) }
    }
    case 'save_update_policy': {
      const interval = parseIntervalArg(args.checkIntervalHours)
      const channel = parseChannelArg(args.channel)
      const source = parseSourceArg(args.source)
      const policy = saveUpdatePolicy({
        ...(typeof args.autoCheck === 'boolean' ? { autoCheck: args.autoCheck } : {}),
        ...(typeof args.autoApply === 'boolean' ? { autoApply: args.autoApply } : {}),
        ...(channel ? { channel } : {}),
        ...(source ? { source } : {}),
        ...(interval ? { checkIntervalHours: interval } : {}),
      }, homeDir)
      return { ok: true, action, policy, state: collectScaleAppState(stateCtx) }
    }
    case 'open_browser': {
      const launched = executeScaleOpenDashboard(
        { page: optionalTrimmedString(args.page) ?? 'agents', openBrowser: true },
        options,
      )
      return { action, ...launched }
    }
    default:
      throw new Error(`Unknown app action: ${String(args.action ?? '')}`)
  }
}

/**
 * 渲染遵循 SEP-1865 MCP Apps 协议的单文件自包含 HTML 治理控制台，零外部脚本依赖。
 */
export function renderScaleDashboardMcpAppHtml(snapshot: ScaleDashboardAppSnapshot): string {
  const initialUrl = safeHttpUrl(snapshot.dashboardUrl) ?? 'http://127.0.0.1:3210/#agents'
  const initialStatus = snapshot.serviceStatus?.trim() || 'ready'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>SCALE Governance Dashboard</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: var(--color-background-primary, #f6f8fa);
      --card: var(--color-background-secondary, #ffffff);
      --card-alt: var(--color-background-tertiary, #f1f5f9);
      --text: var(--color-text-primary, #1f2328);
      --muted: var(--color-text-secondary, #656d76);
      --border: var(--color-border-primary, #d0d7de);
      --accent: var(--color-background-info, #0969da);
      --accent-text: #ffffff;
      --ok-bg: #dafbe1;
      --ok-fg: #116329;
      --warn-bg: #fff8c5;
      --warn-fg: #7d4e00;
      --danger: #cf222e;
    }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --bg: var(--color-background-primary, #0d1117);
        --card: var(--color-background-secondary, #161b22);
        --card-alt: var(--color-background-tertiary, #1f242c);
        --text: var(--color-text-primary, #e6edf3);
        --muted: var(--color-text-secondary, #8b949e);
        --border: var(--color-border-primary, #30363d);
        --accent: var(--color-background-info, #2f81f7);
        --ok-bg: #12261e;
        --ok-fg: #56d364;
        --warn-bg: #2b2111;
        --warn-fg: #e3b341;
        --danger: #f85149;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 12px;
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      line-height: 1.45;
    }
    .shell { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 10px; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .title { font-size: 15px; font-weight: 700; margin: 0; }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pill {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: var(--card-alt);
      border: 1px solid var(--border);
      color: var(--text);
    }
    .pill.ok { background: var(--ok-bg); color: var(--ok-fg); border-color: transparent; }
    .pill.warn { background: var(--warn-bg); color: var(--warn-fg); border-color: transparent; }
    .tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
    .tab-btn {
      background: transparent;
      border: 1px solid transparent;
      color: var(--muted);
      padding: 5px 11px;
      border-radius: 7px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    .tab-btn[data-active="true"] {
      background: var(--card-alt);
      border-color: var(--border);
      color: var(--text);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(115px, 1fr));
      gap: 8px;
      margin: 10px 0;
    }
    .stat { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; background: var(--bg); }
    .stat-label { color: var(--muted); font-size: 11px; }
    .stat-value { font-size: 17px; font-weight: 700; margin-top: 2px; }
    .btn {
      background: var(--accent);
      color: var(--accent-text);
      border: 0;
      border-radius: 7px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
    }
    .btn-ghost {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .btn-ghost[data-active="true"] { border-color: var(--accent); color: var(--accent); font-weight: 600; }
    .btn-danger { color: var(--danger); border-color: var(--danger); }
    .meta { color: var(--muted); font-size: 12px; word-break: break-all; }
    .list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
    .item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--bg);
    }
    .item-name { font-weight: 600; font-size: 12.5px; }
    .caps { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 3px; }
    .cap { font-size: 10.5px; color: var(--muted); padding: 1px 6px; border: 1px solid var(--border); border-radius: 4px; }
    .hidden { display: none; }
    code {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 3px 7px;
      font-size: 11.5px;
    }
    select, input[type="text"] {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="shell">
    <div class="card">
      <div class="head">
        <div class="row">
          <h1 class="title">SCALE Governance Dashboard</h1>
          <span id="version-badge" class="pill">v${escapeHtml(SCALE_ENGINE_VERSION)}</span>
        </div>
        <span id="service-status" class="pill ok">${escapeHtml(initialStatus)}</span>
      </div>
      <div class="tabs" role="tablist" style="margin-top:10px;">
        <button type="button" class="tab-btn" data-tab="overview" data-active="true">总览与规范</button>
        <button type="button" class="tab-btn" data-tab="agents" data-active="false">多平台插件</button>
        <button type="button" class="tab-btn" data-tab="updates" data-active="false">更新与审计</button>
      </div>

      <section id="tab-overview">
        <div class="grid">
          <div class="stat"><div class="stat-label">已接入 Agent</div><div id="agent-connected-count" class="stat-value">-</div></div>
          <div class="stat"><div class="stat-label">自定义规范</div><div id="custom-rules-count" class="stat-value">-</div></div>
          <div class="stat"><div class="stat-label">待审核进化</div><div id="pending-cand-count" class="stat-value">-</div></div>
          <div class="stat"><div class="stat-label">Artifacts</div><div id="artifact-count" class="stat-value">${escapeHtml(String(snapshot.artifactCount))}</div></div>
          <div class="stat"><div class="stat-label">Events</div><div id="event-count" class="stat-value">${escapeHtml(String(snapshot.eventCount))}</div></div>
        </div>
        <div class="row" role="group" aria-label="Dashboard pages" style="margin-bottom:8px;">
          <button type="button" class="btn-ghost" data-page="agents" data-active="true">Agents</button>
          <button type="button" class="btn-ghost" data-page="standards" data-active="false">Standards</button>
          <button type="button" class="btn-ghost" data-page="shadow-replay" data-active="false">Shadow Replay</button>
          <button type="button" class="btn-ghost" id="refresh-btn">刷新状态</button>
          <button type="button" class="btn-ghost" id="sync-all-btn">同步已检测 Agent</button>
        </div>
        <div class="meta">Project: <span id="project-dir">${escapeHtml(snapshot.projectDir)}</span></div>
        <div class="meta" id="summary-line" style="margin:6px 0 10px;">SCALE 治理控制面已连接。</div>
        <div class="row">
          <a id="open-browser-btn" class="btn" href="${escapeHtml(initialUrl)}" target="_blank" rel="noopener noreferrer">在浏览器打开完整 Dashboard</a>
          <button type="button" class="btn-ghost" id="copy-cli-btn">复制 scale open</button>
          <code id="cli-command">scale open --page agents</code>
        </div>
      </section>

      <section id="tab-agents" class="hidden">
        <div class="head" style="margin-top:10px;">
          <span class="meta" id="agents-summary">正在读取本地 Agent 插件状态...</span>
          <button type="button" class="btn-ghost" id="agents-sync-detected-btn">一键安装/刷新已检测 Agent</button>
        </div>
        <div id="agents-list" class="list"></div>
      </section>

      <section id="tab-updates" class="hidden">
        <div class="row" style="margin-top:10px;">
          <span class="meta">安装模式: <strong id="install-mode-label">-</strong></span>
          <span class="meta">最新版本: <strong id="latest-version-label">-</strong></span>
        </div>
        <div class="row" style="margin-top:8px;">
          <label class="meta">来源:
            <select id="source-select">
              <option value="npm">npm</option>
              <option value="github-release">GitHub Releases</option>
            </select>
          </label>
          <label class="meta">渠道:
            <select id="channel-select">
              <option value="stable">stable</option>
              <option value="beta">beta</option>
            </select>
          </label>
          <label class="meta"><input type="checkbox" id="auto-check-box"> 自动检查</label>
          <button type="button" class="btn-ghost" id="save-policy-btn">保存策略</button>
          <button type="button" class="btn" id="check-update-btn">立即检查更新</button>
        </div>
        <div id="audit-list" class="list" style="margin-top:10px;"></div>
      </section>
    </div>
  </div>
  <script>
    (function () {
      var rpcSeq = 1;
      var activePage = 'agents';
      var hostCaps = {};
      var pendingRpc = {};

      function sendToHost(payload) {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(payload, '*');
        }
      }

      function requestHost(method, params, cb) {
        if (!window.parent || window.parent === window) return;
        var id = 'scale-app-' + (rpcSeq++);
        pendingRpc[id] = cb || function () {};
        sendToHost({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
      }

      function applyThemeContext(ctx) {
        if (!ctx || typeof ctx !== 'object') return;
        if (ctx.theme === 'light' || ctx.theme === 'dark') {
          document.documentElement.setAttribute('data-theme', ctx.theme);
          document.documentElement.style.colorScheme = ctx.theme;
        }
        var vars = ctx.styles && ctx.styles.variables;
        if (vars && typeof vars === 'object') {
          Object.keys(vars).forEach(function (k) {
            if (typeof vars[k] === 'string') document.documentElement.style.setProperty(k, vars[k]);
          });
        }
      }

      function markActivePage(page) {
        activePage = page;
        document.querySelectorAll('[data-page]').forEach(function (btn) {
          btn.setAttribute('data-active', btn.getAttribute('data-page') === page ? 'true' : 'false');
        });
        var cmd = document.getElementById('cli-command');
        if (cmd) cmd.textContent = 'scale open --page ' + page;
      }

      function switchTab(tab) {
        document.querySelectorAll('[data-tab]').forEach(function (btn) {
          btn.setAttribute('data-active', btn.getAttribute('data-tab') === tab ? 'true' : 'false');
        });
        ['overview', 'agents', 'updates'].forEach(function (name) {
          var el = document.getElementById('tab-' + name);
          if (el) el.classList.toggle('hidden', name !== tab);
        });
      }

      function setText(id, value) {
        var el = document.getElementById(id);
        if (el && value !== undefined && value !== null) el.textContent = String(value);
      }

      function createCapEl(text) {
        var span = document.createElement('span');
        span.className = 'cap';
        span.textContent = text;
        return span;
      }

      function createUninstallBtn(agentId) {
        var rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn-ghost btn-danger';
        rmBtn.textContent = '卸载';
        rmBtn.onclick = function () {
          if (rmBtn.dataset.armed === '1') {
            callAction('uninstall_apply', { agents: [agentId] });
            return;
          }
          rmBtn.dataset.armed = '1';
          rmBtn.textContent = '确认卸载';
          setTimeout(function () { rmBtn.dataset.armed = ''; rmBtn.textContent = '卸载'; }, 4000);
        };
        return rmBtn;
      }

      function createAgentRowEl(agent) {
        var row = document.createElement('div');
        row.className = 'item';
        var left = document.createElement('div');
        var title = document.createElement('div');
        title.className = 'item-name';
        title.textContent = agent.displayName + ' ';
        var statusPill = document.createElement('span');
        statusPill.className = 'pill ' + (agent.installed ? 'ok' : 'warn');
        statusPill.textContent = agent.installed ? '已接入' : '待安装';
        title.appendChild(statusPill);
        left.appendChild(title);

        var caps = document.createElement('div');
        caps.className = 'caps';
        [['rules','规则'],['hooks','Hooks'],['mcp','MCP'],['pluginBundle','插件包']].forEach(function (pair) {
          if (agent.capabilities && agent.capabilities[pair[0]]) caps.appendChild(createCapEl(pair[1]));
        });
        caps.appendChild(createCapEl(agent.uiPanelLabel || agent.uiPanelMode || ''));
        left.appendChild(caps);

        var right = document.createElement('div');
        right.className = 'row';
        var syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'btn-ghost';
        syncBtn.textContent = agent.installed ? '刷新' : '安装';
        syncBtn.onclick = function () { callAction('sync_agents', { agents: [agent.id] }); };
        right.appendChild(syncBtn);
        if (agent.installed) right.appendChild(createUninstallBtn(agent.id));
        row.appendChild(left);
        row.appendChild(right);
        return row;
      }

      function renderAgents(agents) {
        var list = document.getElementById('agents-list');
        if (!list || !Array.isArray(agents)) return;
        var installedCount = agents.filter(function (a) { return a.installed; }).length;
        var detectedCount = agents.filter(function (a) { return a.detected; }).length;
        setText('agent-connected-count', installedCount + '/' + detectedCount);
        setText('agents-summary', '已检测 ' + detectedCount + ' 个宿主 · 已接入 ' + installedCount + ' 个');
        list.innerHTML = '';
        agents.filter(function (a) { return a.detected || a.installed; }).forEach(function (agent) {
          list.appendChild(createAgentRowEl(agent));
        });
      }

      function renderState(state) {
        if (!state || typeof state !== 'object') return;
        if (state.version) setText('version-badge', 'v' + state.version);
        if (state.projectDir) setText('project-dir', state.projectDir);
        if (typeof state.artifactCount === 'number') setText('artifact-count', state.artifactCount);
        if (typeof state.eventCount === 'number') setText('event-count', state.eventCount);
        if (state.dashboardUrl) {
          var link = document.getElementById('open-browser-btn');
          if (link) link.setAttribute('href', state.dashboardUrl.replace(/#.*$/, '') + '/#' + encodeURIComponent(activePage));
        }
        if (state.standards) {
          setText('custom-rules-count', state.standards.enabledCustomRulesCount + '/' + state.standards.customRulesCount);
          setText('pending-cand-count', state.standards.pendingCandidatesCount);
        }
        if (Array.isArray(state.agents)) renderAgents(state.agents);
        setText('install-mode-label', state.installMode || '-');
        if (state.update && state.update.policy) {
          var p = state.update.policy;
          setText('latest-version-label', p.latestVersion ? 'v' + p.latestVersion : '未检查');
          var srcEl = document.getElementById('source-select');
          if (srcEl) srcEl.value = p.source || 'npm';
          var ch = document.getElementById('channel-select');
          if (ch) ch.value = p.channel || 'stable';
          var ac = document.getElementById('auto-check-box');
          if (ac) ac.checked = Boolean(p.autoCheck);
        }
        var audits = state.update && state.update.recentAudits;
        var auditBox = document.getElementById('audit-list');
        if (auditBox && Array.isArray(audits)) {
          auditBox.innerHTML = '';
          audits.slice(0, 5).forEach(function (item) {
            var div = document.createElement('div');
            div.className = 'item';
            div.textContent = '[' + item.action + '] ' + item.target + ' — ' + item.outcome;
            auditBox.appendChild(div);
          });
        }
      }

      function applyPayload(data) {
        if (!data || typeof data !== 'object') return;
        if (data.state) renderState(data.state);
        if (Array.isArray(data.agents)) renderState(data);
        if (typeof data.url === 'string' && /^https?:\\/\\//i.test(data.url)) {
          var link = document.getElementById('open-browser-btn');
          if (link) link.setAttribute('href', data.url);
        }
        if (typeof data.serviceStatus === 'string' && data.serviceStatus) setText('service-status', data.serviceStatus);
        if (typeof data.summary === 'string' && data.summary) setText('summary-line', data.summary);
        if (data.check && typeof data.check.latestVersion === 'string') {
          setText('summary-line', data.check.updateAvailable ? ('发现新版本 v' + data.check.latestVersion) : ('当前已是最新 v' + data.check.currentVersion));
        }
        if (typeof data.page === 'string' && data.page) markActivePage(data.page);
      }

      function extractResultPayload(res) {
        if (!res || typeof res !== 'object') return null;
        if (res.structuredContent && typeof res.structuredContent === 'object') return res.structuredContent;
        var content = Array.isArray(res.content) ? res.content : [];
        for (var i = 0; i < content.length; i++) {
          if (content[i] && typeof content[i].text === 'string') {
            try { return JSON.parse(content[i].text); } catch (e) {}
          }
        }
        return null;
      }

      function callHostTool(toolName, args, cb) {
        if (!window.parent || window.parent === window) {
          setText('summary-line', '独立预览模式：点击按钮或运行 scale open 查看完整控制台。');
          return;
        }
        requestHost('tools/call', { name: toolName, arguments: args || {} }, function (res) {
          var payload = extractResultPayload(res);
          applyPayload(payload);
          if (cb) cb(payload);
        });
      }

      function callAction(action, extra) {
        setText('summary-line', '正在执行: ' + action + '...');
        callHostTool('scale_app_action', Object.assign({ action: action }, extra || {}));
      }

      document.querySelectorAll('[data-tab]').forEach(function (btn) {
        btn.addEventListener('click', function () { switchTab(btn.getAttribute('data-tab') || 'overview'); });
      });
      document.querySelectorAll('[data-page]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var page = btn.getAttribute('data-page') || 'agents';
          markActivePage(page);
          callHostTool('scale_open_dashboard', { page: page, openBrowser: false });
        });
      });

      document.getElementById('refresh-btn').addEventListener('click', function () {
        callHostTool('scale_stats', {});
        callHostTool('scale_app_state', {});
      });
      document.getElementById('sync-all-btn').addEventListener('click', function () { callAction('sync_agents', {}); });
      document.getElementById('agents-sync-detected-btn').addEventListener('click', function () { callAction('sync_agents', {}); });
      document.getElementById('check-update-btn').addEventListener('click', function () {
        var ch = document.getElementById('channel-select');
        var srcEl = document.getElementById('source-select');
        callAction('check_update', {
          channel: ch ? ch.value : 'stable',
          source: srcEl ? srcEl.value : 'npm'
        });
      });
      document.getElementById('save-policy-btn').addEventListener('click', function () {
        var ch = document.getElementById('channel-select');
        var srcEl = document.getElementById('source-select');
        var ac = document.getElementById('auto-check-box');
        callAction('save_update_policy', {
          channel: ch ? ch.value : 'stable',
          source: srcEl ? srcEl.value : 'npm',
          autoCheck: ac ? ac.checked : true
        });
      });
      document.getElementById('open-browser-btn').addEventListener('click', function (ev) {
        var href = ev.currentTarget.getAttribute('href');
        if (window.parent && window.parent !== window) {
          ev.preventDefault();
          if (hostCaps.openLinks && href) {
            requestHost('ui/open-link', { url: href });
          } else {
            callAction('open_browser', { page: activePage });
          }
        }
      });
      document.getElementById('copy-cli-btn').addEventListener('click', function () {
        var cmd = 'scale open --page ' + activePage;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(cmd).then(function () { setText('summary-line', '已复制: ' + cmd); }).catch(function () {});
        }
      });

      window.addEventListener('message', function (event) {
        var msg = event && event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.method === 'ping' && msg.id !== undefined) {
          sendToHost({ jsonrpc: '2.0', id: msg.id, result: {} });
          return;
        }
        if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
          applyThemeContext(msg.params);
          return;
        }
        if (msg.method === 'ui/notifications/tool-result' && msg.params) {
          applyPayload(extractResultPayload(msg.params));
          return;
        }
        if (msg.id && pendingRpc[msg.id]) {
          var cb = pendingRpc[msg.id];
          delete pendingRpc[msg.id];
          cb(msg.result);
        }
      });

      if (window.parent && window.parent !== window) {
        requestHost('ui/initialize', {
          protocolVersion: '2026-01-26',
          appInfo: { name: 'SCALE Governance Dashboard', version: '${escapeHtml(SCALE_ENGINE_VERSION)}' },
          appCapabilities: {}
        }, function (res) {
          if (res && res.hostCapabilities) hostCaps = res.hostCapabilities;
          if (res && res.hostContext) applyThemeContext(res.hostContext);
          sendToHost({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
          callHostTool('scale_app_state', {});
        });
      }
    })();
  </script>
</body>
</html>`
}

function parseSourceArg(value: unknown): ScaleUpdateSource | undefined {
  const s = optionalTrimmedString(value)?.toLowerCase()
  return s === 'github-release' || s === 'npm' ? s : undefined
}

function parseChannelArg(value: unknown): ScaleUpdateChannel | undefined {
  const s = optionalTrimmedString(value)?.toLowerCase()
  return s === 'stable' || s === 'beta' ? s : undefined
}

function parseIntervalArg(value: unknown): ScaleCheckIntervalHours | undefined {
  const n = Number(value)
  return n === 6 || n === 24 || n === 168 ? n : undefined
}

function optionalTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function parsePortValue(value: unknown, fallback: number): number {
  const num = Number(value ?? fallback)
  return Number.isInteger(num) && num > 0 && num <= 65535 ? num : fallback
}

function safeHttpUrl(value: unknown): string | undefined {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? value.trim() : undefined
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
