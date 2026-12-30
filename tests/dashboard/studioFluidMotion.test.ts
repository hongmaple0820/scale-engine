import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const MCP_APP_SRC = join(REPO_ROOT, 'dashboard', 'mcp-app', 'src')

describe('Phase 3: SCALE Studio Fluid Motion & 150ms Adaptive Boot Contracts', () => {
  it('defines unified spring motion tokens and eliminates all transition: all declarations in styles.css', () => {
    const css = readFileSync(join(MCP_APP_SRC, 'styles.css'), 'utf8')

    // Zero transition: all anywhere in Studio stylesheet
    const transAllMatches = css.match(/transition\s*:[^;]*\ball\b/gi) ?? []
    expect(transAllMatches, 'styles.css must have zero transition: all declarations').toEqual([])

    // Unified Apple-grade Fluid Motion tokens
    for (const token of [
      '--ease-spring:',
      '--ease-spring-snappy:',
      '--ease-out:',
      '--ease-in-out:',
      '--dur-instant:',
      '--dur-fast:',
      '--dur-base:',
      '--dur-sheet:',
      '--dur-sheet-exit:',
    ]) {
      expect(css, `missing motion token ${token}`).toContain(token)
    }

    // Interruptible presence state rules for overlays & toasts
    for (const selector of [
      '.drawer-backdrop[data-state="entering"]',
      '.drawer-panel[data-state="exiting"]',
      '.modal-backdrop[data-state="entering"]',
      '.modal-card[data-state="exiting"]',
      '.cmd-dialog[data-state="entering"]',
      '.mobile-nav-sheet[data-state="entering"]',
      '.toast-rich[data-state="exiting"]',
    ]) {
      expect(css, `missing presence transition selector ${selector}`).toContain(selector)
    }

    // Zero scale(0) entry redline
    expect(css).not.toMatch(/transform\s*:\s*[^;]*\bscale\(\s*0\s*\)/i)

    // Accessibility fallbacks: reduced motion + reduced transparency
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('@media (prefers-reduced-transparency: reduce)')
  })

  it('replaces the 5.4s artificial BootSplash floor with 150ms adaptive instant launch', () => {
    const bootSrc = readFileSync(join(MCP_APP_SRC, 'components', 'BootSplash.tsx'), 'utf8')

    expect(bootSrc).toContain('export const BOOT_ADAPTIVE_THRESHOLD_MS = 150')
    expect(bootSrc).not.toMatch(/MIN_BOOT_DURATION_MS\s*=\s*5\d{3}/)
    expect(bootSrc).not.toContain('5400')
    expect(bootSrc).toContain('data-mode={replay ? \'replay\' : \'adaptive\'}')
    expect(bootSrc).toContain('data-threshold-ms={String(adaptiveThresholdMs)}')
  })

  it('wires usePresence into Drawer, ConfirmDialog, CommandPalette, MobileNavDrawer, and ToastCard', () => {
    const hookPath = join(MCP_APP_SRC, 'hooks', 'usePresence.ts')
    expect(existsSync(hookPath)).toBe(true)
    const hookSrc = readFileSync(hookPath, 'utf8')
    expect(hookSrc).toContain("export function usePresence(")
    expect(hookSrc).toContain("'entering'")
    expect(hookSrc).toContain("'entered'")
    expect(hookSrc).toContain("'exiting'")
    expect(hookSrc).toContain('prefers-reduced-motion')

    for (const rel of [
      'components/Drawer.tsx',
      'components/ConfirmDialog.tsx',
      'components/CommandPalette.tsx',
      'main.tsx',
    ]) {
      const src = readFileSync(join(MCP_APP_SRC, rel), 'utf8')
      expect(src, `${rel} must use usePresence`).toContain('usePresence')
      expect(src, `${rel} must bind data-state`).toContain('data-state=')
    }
  })

  it('emits unified motion tokens and zero transition:all in built single-file Studio bundle', () => {
    const bundlePath = join(REPO_ROOT, 'dist', 'plugin-bundle', 'dashboard-app.html')
    if (!existsSync(bundlePath)) return
    const html = readFileSync(bundlePath, 'utf8')
    expect(html).toContain('--ease-spring-snappy')
    expect(html).toContain('--dur-sheet-exit')
    expect(html).not.toMatch(/transition\s*:[^;}]*\ball\b/i)
    expect(html).toContain('data-threshold-ms')
  })
})
