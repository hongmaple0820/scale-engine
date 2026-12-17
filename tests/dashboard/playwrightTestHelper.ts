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

export async function closeBrowserBounded(
  browser: { close: () => Promise<void> } | undefined,
  timeoutMs = 5_000,
): Promise<void> {
  if (!browser) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      browser.close().catch(() => undefined),
      new Promise<void>((resolveTimeout) => {
        timer = setTimeout(resolveTimeout, timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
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
