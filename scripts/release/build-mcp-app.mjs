import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'

const ROOT = process.cwd()
const ENTRY_TSX = resolve(ROOT, 'dashboard', 'mcp-app', 'src', 'main.tsx')
const STYLES_CSS = resolve(ROOT, 'dashboard', 'mcp-app', 'src', 'styles.css')
const OUT_DIR = resolve(ROOT, 'dist', 'plugin-bundle')
const OUT_HTML = resolve(OUT_DIR, 'dashboard-app.html')
const SPA_OUT_DIR = resolve(ROOT, 'dist', 'dashboard', 'spa')
const SPA_OUT_HTML = resolve(SPA_OUT_DIR, 'index.html')

async function main() {
  const build = await rolldown({
    input: ENTRY_TSX,
    platform: 'browser',
    tsconfig: resolve(ROOT, 'dashboard', 'mcp-app', 'tsconfig.json'),
  })
  let bundleCode = ''
  try {
    const out = await build.generate({
      format: 'iife',
      name: 'ScaleGovernanceStudio',
      codeSplitting: false,
      minify: true,
    })
    bundleCode = out.output.map(chunk => ('code' in chunk ? chunk.code : '')).join('\n')
  } finally {
    await build.close()
  }

  const css = readFileSync(STYLES_CSS, 'utf-8')
  const safeCss = css.replace(/<\/style>/gi, '<\\/style>')
  const safeJs = bundleCode.replace(/<\/script>/gi, '<\\/script>')

  const themeBoot = "try{var m=localStorage.getItem('scale.studio.theme.v2')||'system';document.documentElement.setAttribute('data-theme',m);if(m==='light'||m==='dark'){document.documentElement.style.colorScheme=m}}catch(e){}"

  const iconPath = resolve(ROOT, 'assets', 'brand', 'scale-engine-icon.svg')
  const faviconHref = `data:image/svg+xml;base64,${readFileSync(iconPath).toString('base64')}`

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <title>SCALE Studio — SCALE Engine</title>
  <link rel="icon" type="image/svg+xml" href="${faviconHref}">
  <script>${themeBoot}</script>
  <style>${safeCss}</style>
</head>
<body>
  <div id="app"></div>
  <!--SCALE_INITIAL_SNAPSHOT-->
  <script>${safeJs}</script>
</body>
</html>
`

  if (/<script[^>]+src=["']https?:\/\//i.test(html)) {
    throw new Error('MCP App bundle must be single-file without external script URLs.')
  }

  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(OUT_HTML, html, 'utf-8')
  mkdirSync(SPA_OUT_DIR, { recursive: true })
  writeFileSync(SPA_OUT_HTML, html, 'utf-8')
  const kb = Math.round(statSync(OUT_HTML).size / 1024)
  process.stdout.write(`[mcp-app] built unified Studio HTML -> ${OUT_HTML} & ${SPA_OUT_HTML} (${kb} KB)\n`)
}

main().catch((err) => {
  process.stderr.write(`[mcp-app] failed: ${err instanceof Error ? err.stack || err.message : String(err)}\n`)
  process.exit(1)
})
