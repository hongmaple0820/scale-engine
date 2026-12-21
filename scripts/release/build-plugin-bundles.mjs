import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'

const ROOT = process.cwd()
const OUT_DIR = resolve(ROOT, 'dist', 'plugin-bundle')

const ENTRYPOINTS = [
  {
    name: 'scale-mcp.mjs',
    input: resolve(ROOT, 'dist', 'api', 'mcpStdio.js'),
    shebang: true,
  },
  {
    name: 'scale-gate.mjs',
    input: resolve(ROOT, 'dist', 'hooks', 'antigravity-gate.js'),
    shebang: true,
  },
  {
    name: 'scale-shield.mjs',
    input: resolve(ROOT, 'dist', 'shield', 'ProtectedPaths.js'),
    shebang: false,
  },
]

const BANNER_CJS_COMPAT = [
  "import { createRequire as __scaleCreateRequire } from 'node:module';",
  "import { dirname as __scalePathDirname } from 'node:path';",
  "import { fileURLToPath as __scaleFileURLToPath } from 'node:url';",
  "process.env.SCALE_STANDALONE_BUNDLE = process.env.SCALE_STANDALONE_BUNDLE || '1';",
  "const require = __scaleCreateRequire(import.meta.url);",
  "const __filename = __scaleFileURLToPath(import.meta.url);",
  "const __dirname = __scalePathDirname(__filename);",
].join(' ')

const SHIMMED_OPTIONAL_DEPS = new Set([
  'better-sqlite3',
  'playwright',
  'pino-pretty',
  '@typescript-eslint/typescript-estree',
  'typescript',
])

function optionalDepsPlugin() {
  return {
    name: 'scale-optional-native-deps',
    resolveId(source) {
      if (SHIMMED_OPTIONAL_DEPS.has(source)) {
        return `\0scale-shim:${source}`
      }
      return null
    },
    load(id) {
      if (!id.startsWith('\0scale-shim:')) return null
      const pkgName = id.slice('\0scale-shim:'.length)
      if (pkgName === '@typescript-eslint/typescript-estree') {
        return [
          `let __loaded = null;`,
          `try { __loaded = require('@typescript-eslint/typescript-estree'); } catch {}`,
          `export const AST_NODE_TYPES = (__loaded && __loaded.AST_NODE_TYPES) || {};`,
          `export const parse = (__loaded && typeof __loaded.parse === 'function')`,
          `  ? __loaded.parse`,
          `  : function parseUnavailable() {`,
          `      throw new Error('Optional dependency @typescript-eslint/typescript-estree is unavailable in standalone plugin runtime.');`,
          `    };`,
          `const __resolved = __loaded || { AST_NODE_TYPES, parse };`,
          `export default __resolved;`,
        ].join('\n')
      }
      return [
        `const __pkgName = ${JSON.stringify(pkgName)};`,
        `let __loaded = null;`,
        `try { __loaded = require(__pkgName); } catch {}`,
        `const __fallback = function OptionalDependencyUnavailable() {`,
        `  throw new Error('Optional dependency ' + __pkgName + ' is unavailable in standalone plugin runtime.');`,
        `};`,
        `const __resolved = __loaded && typeof __loaded === 'object' && 'default' in __loaded ? __loaded.default : (__loaded || __fallback);`,
        `export default __resolved;`,
      ].join('\n')
    },
  }
}

async function bundleOne(entry) {
  const outFile = resolve(OUT_DIR, entry.name)
  const build = await rolldown({
    input: entry.input,
    platform: 'node',
    plugins: [optionalDepsPlugin()],
    external: (id) => id.startsWith('node:'),
  })
  try {
    await build.write({
      file: outFile,
      format: 'esm',
      banner: BANNER_CJS_COMPAT,
      codeSplitting: false,
    })
  } finally {
    await build.close()
  }

  const raw = readFileSync(outFile, 'utf-8')
  const stripped = raw.replace(/^#![^\n]*\n/, '')
  const finalText = entry.shebang ? `#!/usr/bin/env node\n${stripped}` : stripped
  writeFileSync(outFile, finalText, 'utf-8')
  return outFile
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const built = []
  for (const entry of ENTRYPOINTS) {
    built.push(await bundleOne(entry))
  }
  process.stdout.write(`[plugin-bundles] built ${built.length} standalone ESM bundles under ${OUT_DIR}\n`)
}

main().catch((err) => {
  process.stderr.write(`[plugin-bundles] failed: ${err instanceof Error ? err.stack || err.message : String(err)}\n`)
  process.exit(1)
})
