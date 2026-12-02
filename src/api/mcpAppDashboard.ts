// SCALE Engine — MCP App (SEP-1865) & Cross-Host Browser Dashboard Launcher
// 提供统一工具 scale_open_dashboard 与单文件 HTML 资源 ui://scale/dashboard.html

import { resolve } from 'node:path'
import { createOpenCommandReport, type OpenCommandDeps } from '../cli/openCommands.js'

export const SCALE_DASHBOARD_APP_URI = 'ui://scale/dashboard.html'
export const SCALE_DASHBOARD_APP_MIME = 'text/html;profile=mcp-app'

export interface ScaleOpenDashboardInput {
  page?: unknown
  host?: unknown
  port?: unknown
  openBrowser?: unknown
}

export interface ScaleOpenDashboardOptions {
  projectDir?: string
  scaleDir?: string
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
}

export interface ScaleDashboardAppSnapshot {
  projectDir: string
  scaleDir: string
  artifactCount: number
  eventCount: number
  dashboardUrl?: string
  serviceStatus?: string
}

/**
 * 拉起或复用本地 SCALE Dashboard 服务并按需打开系统浏览器，向任意 MCP 宿主返回可点击链接。
 */
export function executeScaleOpenDashboard(
  args: ScaleOpenDashboardInput,
  options: ScaleOpenDashboardOptions = {},
): ScaleOpenDashboardResult {
  const page = optionalTrimmedString(args.page) ?? 'agents'
  const host = optionalTrimmedString(args.host) ?? process.env.SCALE_DASHBOARD_HOST ?? '127.0.0.1'
  const port = parsePortValue(args.port ?? process.env.SCALE_DASHBOARD_PORT, 3210)
  const openBrowser = args.openBrowser !== false
  const projectDir = resolve(options.projectDir ?? process.cwd())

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
}

/**
 * 渲染遵循 SEP-1865 MCP Apps 协议的单文件自包含 HTML 摘要视图，无外部脚本依赖。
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
      --bg: #f6f8fa;
      --card: #ffffff;
      --text: #1f2328;
      --muted: #656d76;
      --border: #d0d7de;
      --accent: #0969da;
      --accent-text: #ffffff;
      --pill-bg: #ddf4ff;
      --pill-text: #0969da;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0d1117;
        --card: #161b22;
        --text: #e6edf3;
        --muted: #8b949e;
        --border: #30363d;
        --accent: #2f81f7;
        --accent-text: #ffffff;
        --pill-bg: #1f334d;
        --pill-text: #79c0ff;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      line-height: 1.5;
    }
    .panel {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
      max-width: 680px;
    }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
    }
    .title { font-size: 15px; font-weight: 600; margin: 0; }
    .pill {
      background: var(--pill-bg);
      color: var(--pill-text);
      border-radius: 999px;
      padding: 2px 10px;
      font-size: 11px;
      font-weight: 600;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    .stat {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
    }
    .stat-label { color: var(--muted); font-size: 11px; }
    .stat-value { font-size: 18px; font-weight: 600; margin-top: 2px; }
    .meta {
      color: var(--muted);
      font-size: 12px;
      word-break: break-all;
      margin-bottom: 14px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .pages {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 12px;
    }
    .btn {
      display: inline-block;
      background: var(--accent);
      color: var(--accent-text);
      text-decoration: none;
      font-weight: 600;
      padding: 7px 14px;
      border-radius: 7px;
      border: 0;
      cursor: pointer;
      font-size: 12px;
    }
    .btn-ghost {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      padding: 5px 10px;
      border-radius: 7px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
    }
    .btn-ghost[data-active="true"] {
      border-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }
    code {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="panel">
    <div class="head">
      <h1 class="title">SCALE Governance Dashboard</h1>
      <span id="service-status" class="pill">${escapeHtml(initialStatus)}</span>
    </div>
    <div class="grid">
      <div class="stat">
        <div class="stat-label">Artifacts</div>
        <div id="artifact-count" class="stat-value">${escapeHtml(String(snapshot.artifactCount))}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Events</div>
        <div id="event-count" class="stat-value">${escapeHtml(String(snapshot.eventCount))}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Protocol</div>
        <div class="stat-value" style="font-size:13px;padding-top:4px;">SEP-1865</div>
      </div>
    </div>
    <div class="pages" role="group" aria-label="Dashboard pages">
      <button type="button" class="btn-ghost" data-page="agents" data-active="true">Agents</button>
      <button type="button" class="btn-ghost" data-page="standards" data-active="false">Standards</button>
      <button type="button" class="btn-ghost" data-page="shadow-replay" data-active="false">Shadow Replay</button>
      <button type="button" class="btn-ghost" id="refresh-btn">刷新状态</button>
    </div>
    <div class="meta">Project: <span id="project-dir">${escapeHtml(snapshot.projectDir)}</span></div>
    <div class="meta" id="summary-line">可通过下方按钮或 CLI 在浏览器打开完整多页控制台。</div>
    <div class="actions">
      <a id="open-browser-btn" class="btn" href="${escapeHtml(initialUrl)}" target="_blank" rel="noopener noreferrer">在浏览器打开完整 Dashboard</a>
      <button type="button" class="btn-ghost" id="copy-cli-btn">复制 scale open</button>
      <code id="cli-command">scale open --page agents</code>
    </div>
  </div>
  <script>
    (function () {
      var rpcSeq = 1;
      var activePage = 'agents';
      var pendingRpc = {};

      function safeUrl(value) {
        return typeof value === 'string' && /^https?:\\/\\//i.test(value) ? value : null;
      }

      function setPageUrl(baseOrUrl, page) {
        var normalized = String(baseOrUrl || 'http://127.0.0.1:3210').replace(/#.*$/, '').replace(/\\/+$/, '');
        return normalized + '/#' + encodeURIComponent(page);
      }

      function markActivePage(page) {
        activePage = page;
        var buttons = document.querySelectorAll('[data-page]');
        for (var i = 0; i < buttons.length; i++) {
          var isMatch = buttons[i].getAttribute('data-page') === page;
          buttons[i].setAttribute('data-active', isMatch ? 'true' : 'false');
        }
        var cmd = document.getElementById('cli-command');
        if (cmd) cmd.textContent = 'scale open --page ' + page;
      }

      function applyPayload(data) {
        if (!data || typeof data !== 'object') return;
        var url = safeUrl(data.url);
        if (url) {
          var link = document.getElementById('open-browser-btn');
          if (link) link.setAttribute('href', url);
        }
        if (typeof data.artifactCount === 'number') {
          var ac = document.getElementById('artifact-count');
          if (ac) ac.textContent = String(data.artifactCount);
        }
        if (typeof data.eventCount === 'number') {
          var ec = document.getElementById('event-count');
          if (ec) ec.textContent = String(data.eventCount);
        }
        if (typeof data.serviceStatus === 'string' && data.serviceStatus) {
          var badge = document.getElementById('service-status');
          if (badge) badge.textContent = data.serviceStatus;
        }
        if (typeof data.projectDir === 'string' && data.projectDir) {
          var proj = document.getElementById('project-dir');
          if (proj) proj.textContent = data.projectDir;
        }
        if (typeof data.summary === 'string' && data.summary) {
          var line = document.getElementById('summary-line');
          if (line) line.textContent = data.summary;
        }
        if (typeof data.page === 'string' && data.page) {
          markActivePage(data.page);
        }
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

      function callHostTool(toolName, args) {
        if (!window.parent || window.parent === window) {
          var link = document.getElementById('open-browser-btn');
          if (link && toolName === 'scale_open_dashboard' && args && args.page) {
            link.setAttribute('href', setPageUrl(link.getAttribute('href'), args.page));
          }
          var line = document.getElementById('summary-line');
          if (line) line.textContent = '独立预览模式：点击上方蓝色按钮或执行下方 CLI 命令即可打开。';
          return;
        }
        var id = 'scale-app-' + (rpcSeq++);
        pendingRpc[id] = true;
        window.parent.postMessage({
          jsonrpc: '2.0',
          id: id,
          method: 'tools/call',
          params: { name: toolName, arguments: args || {} }
        }, '*');
      }

      var pageButtons = document.querySelectorAll('[data-page]');
      for (var i = 0; i < pageButtons.length; i++) {
        pageButtons[i].addEventListener('click', function (ev) {
          var page = ev.currentTarget.getAttribute('data-page') || 'agents';
          markActivePage(page);
          callHostTool('scale_open_dashboard', { page: page, openBrowser: false });
        });
      }

      var refreshBtn = document.getElementById('refresh-btn');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', function () {
          callHostTool('scale_stats', {});
          callHostTool('scale_open_dashboard', { page: activePage, openBrowser: false });
        });
      }

      var copyBtn = document.getElementById('copy-cli-btn');
      if (copyBtn) {
        copyBtn.addEventListener('click', function () {
          var cmd = 'scale open --page ' + activePage;
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(cmd).then(function () {
              var line = document.getElementById('summary-line');
              if (line) line.textContent = '已复制命令: ' + cmd;
            }).catch(function () {});
          }
        });
      }

      window.addEventListener('message', function (event) {
        var msg = event && event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.method === 'ui/notifications/tool-result' && msg.params) {
          applyPayload(extractResultPayload(msg.params));
          return;
        }
        if (msg.id && pendingRpc[msg.id]) {
          delete pendingRpc[msg.id];
          applyPayload(extractResultPayload(msg.result));
        }
      });
    })();
  </script>
</body>
</html>`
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
