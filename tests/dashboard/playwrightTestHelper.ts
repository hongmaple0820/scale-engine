import { spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const nodeRequire = createRequire(import.meta.url)

export interface PlaywrightChromiumModule {
  executablePath?: () => string
  launch: (opts: {
    headless: boolean
    executablePath?: string
    args?: string[]
    timeout?: number
  }) => Promise<{
    newPage: (opts?: { viewport?: { width: number; height: number } }) => Promise<import('playwright').Page>
    close: () => Promise<void>
  }>
}

export const HEADLESS_LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--disable-default-apps',
  '--no-first-run',
]

export function resolvePlaywrightChromium(): {
  playwrightPkg: { chromium?: PlaywrightChromiumModule } | null
  chromiumReady: boolean
  executablePath?: string
} {
  let playwrightPkg: { chromium?: PlaywrightChromiumModule } | null = null
  try {
    playwrightPkg = nodeRequire('playwright') as { chromium?: PlaywrightChromiumModule }
  } catch {
    return { playwrightPkg: null, chromiumReady: false }
  }

  const chromium = playwrightPkg?.chromium
  if (!chromium) return { playwrightPkg, chromiumReady: false }

  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()
  if (envPath && existsSync(envPath)) {
    return { playwrightPkg, chromiumReady: true, executablePath: envPath }
  }

  try {
    const bundled = chromium.executablePath?.()
    if (bundled && existsSync(bundled)) {
      return { playwrightPkg, chromiumReady: true }
    }
  } catch {
    // ignore missing playwright bundled chromium
  }

  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
        ]

  const found = candidates.find(candidate => Boolean(candidate) && existsSync(candidate))
  return found
    ? { playwrightPkg, chromiumReady: true, executablePath: found }
    : { playwrightPkg, chromiumReady: false }
}

export function buildLaunchArgs(executablePath?: string): string[] {
  return executablePath ? ['--headless=new', ...HEADLESS_LAUNCH_ARGS] : [...HEADLESS_LAUNCH_ARGS]
}

function forceKillBrowserProcess(proc: ChildProcess | null | undefined): void {
  if (!proc) return
  const pid = proc.pid
  if (pid && pid > 0) {
    if (process.platform === 'win32') {
      try {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 3_000,
        })
      } catch {
        // fall through to proc.kill
      }
    } else {
      try { process.kill(-pid, 'SIGKILL') } catch { /* ignore */ }
    }
  }
  try { proc.kill('SIGKILL') } catch { /* ignore */ }
  try { proc.unref?.() } catch { /* ignore */ }
}

export async function closeBrowserBounded(
  browser: { close: () => Promise<void>; process?: () => ChildProcess | null } | undefined,
  timeoutMs = 5_000,
): Promise<void> {
  if (!browser) return
  const proc = typeof browser.process === 'function' ? browser.process() : null
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  try {
    await Promise.race([
      browser.close().then(() => { closed = true }).catch(() => { closed = true }),
      new Promise<void>((resolveTimeout) => {
        timer = setTimeout(resolveTimeout, timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
    if (!closed) {
      forceKillBrowserProcess(proc)
    }
  }
}

export async function closeServerBounded(
  server: { close: (cb: () => void) => void; closeAllConnections?: () => void } | undefined,
  timeoutMs = 5_000,
): Promise<void> {
  if (!server) return
  server.closeAllConnections?.()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose())
      }),
      new Promise<void>((resolveTimeout) => {
        timer = setTimeout(resolveTimeout, timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
