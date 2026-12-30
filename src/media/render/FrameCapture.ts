// Frame capture via Playwright/Chromium (P0.5 spike productized). The page's
// animation state is driven by explicit time injection — frames are a pure
// function of tMs, so a re-run with the same storyboard yields identical
// frames. Playwright is an optional dependency: absence surfaces as
// MEDIA_BIN_MISSING with install guidance instead of a crash.

import { spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { MediaError } from '../errors.js'

export interface CaptureOptions {
  pageHtmlPath: string
  framesDir: string
  width: number
  height: number
  fps: number
  totalFrames: number
  /**
   * Global storyboard time at local frame 0 (ms). Per-scene segment capture
   * passes the scene's start so the page's `__renderFrame` sees absolute time.
   */
  timeOffsetMs?: number
  /** first file index (per-scene segments keep 0; global capture keeps 0) */
  frameStart?: number
  /** called every ~30 frames with (completed, total) for progress reporting */
  onProgress?: (completed: number, total: number) => void
  /** return true to abort between frames (cooperative cancel) */
  isCancelled?: () => boolean
}

export interface CaptureResult {
  framesDir: string
  totalFrames: number
  captureMs: number
  avgMsPerFrame: number
}

// minimal structural types so the module compiles without playwright's types
interface PlaywrightPage {
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'commit'; timeout?: number }): Promise<unknown>
  setContent?(html: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'commit'; timeout?: number }): Promise<unknown>
  evaluate<R, A = unknown>(fn: (arg: A) => R, arg?: A): Promise<R>
  screenshot(options: { path: string; type: 'png'; omitBackground?: boolean }): Promise<unknown>
  close?(): Promise<void>
}
interface PlaywrightBrowser {
  newPage(options: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<PlaywrightPage>
  close(): Promise<void>
  process?(): ChildProcess | null
}
interface PlaywrightChromium {
  executablePath?: () => string
  launch(options: { headless: boolean; executablePath?: string; args?: string[]; timeout?: number }): Promise<PlaywrightBrowser>
}

// FrameCapture only renders trusted, locally generated SceneRenderer static HTML (file:///).
const HEADLESS_LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-sync',
  '--metrics-recording-only',
]

function buildLaunchArgs(executablePath?: string): string[] {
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

async function closeBrowserBounded(browser: PlaywrightBrowser, timeoutMs = 5_000): Promise<void> {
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

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
}

function inlineRelativeImageAssets(html: string, htmlDir: string): string {
  return html.replace(/(<img\b[^>]*\bsrc=")([^"]+)(")/gi, (full, prefix: string, rawSrc: string, suffix: string) => {
    const trimmed = rawSrc.trim()
    if (!trimmed || /^(?:https?:|data:|file:|\/)/i.test(trimmed)) return full
    const targetPath = resolve(htmlDir, trimmed)
    if (!existsSync(targetPath)) return full
    const ext = targetPath.split('.').pop()?.toLowerCase() ?? ''
    const mime = MIME_BY_EXT[ext]
    if (!mime) return full
    const dataUri = `data:${mime};base64,${readFileSync(targetPath).toString('base64')}`
    return `${prefix}${dataUri}${suffix}`
  })
}

async function loadLocalScenePage(page: PlaywrightPage, pageHtmlPath: string): Promise<void> {
  try {
    await page.goto(pathToFileURL(pageHtmlPath).href, { waitUntil: 'domcontentloaded', timeout: 15_000 })
  } catch (err) {
    if (typeof page.setContent !== 'function') throw err
    const html = inlineRelativeImageAssets(readFileSync(pageHtmlPath, 'utf-8'), dirname(pageHtmlPath))
    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15_000 })
  }
  await page.evaluate(() => {
    const doc = (globalThis as unknown as {
      document?: {
        images?: ArrayLike<{
          complete?: boolean
          addEventListener?: (ev: string, fn: () => void, opts?: { once?: boolean }) => void
        }>
      }
    }).document
    const imgs = Array.from(doc?.images ?? [])
    if (imgs.length === 0) return Promise.resolve()
    return Promise.all(
      imgs.map((img) => {
        if (img.complete) return Promise.resolve()
        return new Promise<void>((resolveImg) => {
          const timer = setTimeout(resolveImg, 10_000)
          const done = () => {
            clearTimeout(timer)
            resolveImg()
          }
          img.addEventListener?.('load', done, { once: true })
          img.addEventListener?.('error', done, { once: true })
        })
      }),
    ).then(() => undefined)
  })
}

function resolveChromiumExecutable(chromium: PlaywrightChromium): string | undefined {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()
  if (envPath && existsSync(envPath)) return envPath

  try {
    const bundled = chromium.executablePath?.()
    if (bundled && existsSync(bundled)) return undefined
  } catch {
    // ignore missing playwright executable path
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

  return candidates.find(candidate => Boolean(candidate) && existsSync(candidate))
}

function loadChromium(): PlaywrightChromium {
  try {
    // optional dependency — resolved lazily (createRequire: this is an ESM module)
    return createRequire(import.meta.url)('playwright').chromium as PlaywrightChromium
  } catch {
    throw new MediaError('MEDIA_BIN_MISSING', 'playwright is not installed; run: npm i playwright && npx playwright install chromium', { retryable: false })
  }
}

export async function captureFrames(options: CaptureOptions): Promise<CaptureResult> {
  const chromium = loadChromium()
  mkdirSync(options.framesDir, { recursive: true })

  const executablePath = resolveChromiumExecutable(chromium)
  const browser = await chromium.launch({
    headless: true,
    args: buildLaunchArgs(executablePath),
    timeout: 60_000,
    ...(executablePath ? { executablePath } : {}),
  })
  const started = Date.now()
  let completed = 0
  const timeOffsetMs = options.timeOffsetMs ?? 0
  const frameStart = options.frameStart ?? 0
  let page: PlaywrightPage | undefined
  try {
    page = await browser.newPage({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
    })
    await loadLocalScenePage(page, options.pageHtmlPath)
    for (let frame = 0; frame < options.totalFrames; frame++) {
      if (options.isCancelled?.()) throw new MediaError('MEDIA_JOB_CANCELLED', 'capture cancelled by request', { retryable: false })
      const globalMs = timeOffsetMs + Math.round((frame * 1000) / options.fps)
      await page.evaluate((t: number) => (globalThis as unknown as { __renderFrame(t: number): void }).__renderFrame(t), globalMs)
      const padded = String(frameStart + frame).padStart(5, '0')
      await page.screenshot({ path: join(options.framesDir, `f${padded}.png`), type: 'png' })
      completed = frame + 1
      if (completed % 30 === 0) options.onProgress?.(completed, options.totalFrames)
    }
  } finally {
    await page?.close?.().catch(() => undefined)
    await closeBrowserBounded(browser)
  }
  const captureMs = Date.now() - started
  return { framesDir: options.framesDir, totalFrames: completed, captureMs, avgMsPerFrame: Math.round(captureMs / Math.max(1, completed)) }
}

export interface StillCaptureOptions {
  pageHtmlPath: string
  outPath: string
  width: number
  height: number
}

/**
 * Capture one frame with a transparent background (video-scene overlay layer).
 * The page's own boot call renders t=0; overlays are static by construction.
 */
export async function captureStill(options: StillCaptureOptions): Promise<{ captureMs: number }> {
  const chromium = loadChromium()
  const started = Date.now()
  const executablePath = resolveChromiumExecutable(chromium)
  const browser = await chromium.launch({
    headless: true,
    args: buildLaunchArgs(executablePath),
    timeout: 60_000,
    ...(executablePath ? { executablePath } : {}),
  })
  let page: PlaywrightPage | undefined
  try {
    page = await browser.newPage({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
    })
    await loadLocalScenePage(page, options.pageHtmlPath)
    await page.screenshot({ path: options.outPath, type: 'png', omitBackground: true })
  } finally {
    await page?.close?.().catch(() => undefined)
    await closeBrowserBounded(browser)
  }
  return { captureMs: Date.now() - started }
}
