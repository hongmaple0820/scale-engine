import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildThinKernelBridgeScript,
  buildThinShieldModuleScript,
  getSharedKernelPointerPath,
  inspectSharedKernelHealth,
  readSharedKernel,
  registerSharedKernel,
} from '../../src/plugins/SharedKernel.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeKernel(root: string, version: string, marker: string): void {
  mkdirSync(join(root, 'dist', 'api'), { recursive: true })
  mkdirSync(join(root, 'dist', 'hooks'), { recursive: true })
  mkdirSync(join(root, 'dist', 'shield'), { recursive: true })
  mkdirSync(join(root, 'dist', 'plugin-bundle'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@hongmaple0820/scale-engine', version }), 'utf-8')
  writeFileSync(join(root, 'dist', 'api', 'cli.js'), 'export {}\n', 'utf-8')
  writeFileSync(join(root, 'dist', 'api', 'mcpStdio.js'), `console.log(${JSON.stringify(marker)})\n`, 'utf-8')
  writeFileSync(join(root, 'dist', 'hooks', 'antigravity-gate.js'), `console.log(${JSON.stringify(`gate:${marker}`)})\n`, 'utf-8')
  writeFileSync(join(root, 'dist', 'shield', 'ProtectedPaths.js'), `export const kernelTag = ${JSON.stringify(marker)}\n`, 'utf-8')
  writeFileSync(join(root, 'dist', 'plugin-bundle', 'dashboard-app.html'), '<html></html>', 'utf-8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('SharedKernel pointer and thin-shell bridges', () => {
  it('registers, reads, and verifies shared kernel health', () => {
    const home = makeTempDir('scale-kernel-home-')
    const pkgRoot = makeTempDir('scale-kernel-pkg-')
    makeFakeKernel(pkgRoot, '0.60.0', 'KERNEL_V60')

    const record = registerSharedKernel({ homeDir: home, packageRoot: pkgRoot })
    expect(record.version).toBe('0.60.0')
    expect(existsSync(getSharedKernelPointerPath(home))).toBe(true)

    const loaded = readSharedKernel(home)
    expect(loaded?.version).toBe('0.60.0')

    const health = inspectSharedKernelHealth(home)
    expect(health.registered).toBe(true)
    expect(health.healthy).toBe(true)
    expect(health.missingEntries).toEqual([])
  })

  it('switches live plugin execution across kernel updates and falls back to offline bundle when kernel is absent', async () => {
    const home = makeTempDir('scale-bridge-home-')
    const kernel1 = makeTempDir('scale-kernel-v1-')
    const kernel2 = makeTempDir('scale-kernel-v2-')
    const pluginBin = makeTempDir('scale-plugin-bin-')
    mkdirSync(join(pluginBin, 'offline'), { recursive: true })

    makeFakeKernel(kernel1, '0.60.0', 'FROM_KERNEL_V1')
    makeFakeKernel(kernel2, '0.61.0', 'FROM_KERNEL_V2')

    const bridgePath = join(pluginBin, 'scale-mcp.mjs')
    writeFileSync(
      bridgePath,
      buildThinKernelBridgeScript('mcpStdio', {
        offlineFallbackRelPath: './offline/scale-mcp.mjs',
        isGate: false,
      }),
      'utf-8',
    )
    writeFileSync(
      join(pluginBin, 'offline', 'scale-mcp.mjs'),
      'console.log("FROM_OFFLINE_FALLBACK")\n',
      'utf-8',
    )

    const pointerPath = getSharedKernelPointerPath(home)
    const childEnv = { ...process.env, SCALE_KERNEL_POINTER: pointerPath }

    // 1. Register kernel v1 -> bridge runs v1
    registerSharedKernel({ homeDir: home, packageRoot: kernel1 })
    const out1 = execFileSync(process.execPath, [bridgePath], { encoding: 'utf-8', env: childEnv }).trim()
    expect(out1).toBe('FROM_KERNEL_V1')

    // 2. Upgrade shared kernel to v2 without modifying plugin -> bridge immediately runs v2
    registerSharedKernel({ homeDir: home, packageRoot: kernel2 })
    const out2 = execFileSync(process.execPath, [bridgePath], { encoding: 'utf-8', env: childEnv }).trim()
    expect(out2).toBe('FROM_KERNEL_V2')

    // 3. Remove kernel pointer -> bridge seamlessly falls back to bundled offline script
    rmSync(pointerPath)
    const outOffline = execFileSync(process.execPath, [bridgePath], { encoding: 'utf-8', env: childEnv }).trim()
    expect(outOffline).toBe('FROM_OFFLINE_FALLBACK')

    // 4. Gate fail-open when neither kernel nor offline bundle exists
    const missingGatePath = join(pluginBin, 'scale-gate.mjs')
    writeFileSync(
      missingGatePath,
      buildThinKernelBridgeScript('antigravityGate', {
        offlineFallbackRelPath: './offline/missing-gate.mjs',
        isGate: true,
      }),
      'utf-8',
    )
    const gateOut = execFileSync(process.execPath, [missingGatePath, 'PreToolUse'], {
      encoding: 'utf-8',
      env: childEnv,
    }).trim()
    expect(JSON.parse(gateOut)).toEqual({ decision: 'allow' })

    // 5. Shield loader helper resolves offline fallback when kernel pointer is missing
    const shieldLoaderPath = join(pluginBin, 'scale-shield-loader.mjs')
    writeFileSync(
      shieldLoaderPath,
      buildThinShieldModuleScript({ offlineFallbackRelPath: './offline/scale-shield.mjs' }),
      'utf-8',
    )
    writeFileSync(
      join(pluginBin, 'offline', 'scale-shield.mjs'),
      'export const source = "offline-shield"\n',
      'utf-8',
    )
    const loadedOut = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', `import { loadScaleShield } from ${JSON.stringify(new URL(`file:///${shieldLoaderPath.replace(/\\/g, '/')}`).href)}; const m = await loadScaleShield(); console.log(m?.source);`],
      { encoding: 'utf-8', env: childEnv },
    ).trim()
    expect(loadedOut).toBe('offline-shield')
  })
})
