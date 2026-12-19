#!/usr/bin/env node
/**
 * 单一事实来源生成三个伴生 npm 子包的 R11 双语文档、示意图与社区资产：
 *   - packages/dsh-scale
 *   - packages/opencode-scale
 *   - packages/magpie-scale
 *
 * 产物（每包一份）：
 *   README.md (English) / README.zh-CN.md (简体中文) / assets/preview-{en,zh}.svg / assets/wechat-public.jpg / LICENSE
 *
 * 用法：
 *   node scripts/release/build-companion-docs.mjs          # 生成/同步全部 3 个子包文档
 *   node scripts/release/build-companion-docs.mjs --check  # 逐字节校验是否最新（供 docs:health 调用）
 */
import crypto from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const AUTHOR_SITE = 'https://scale-os.hongmaple.top/'
const PROJECT_SITE = 'https://hongmaple0820.github.io/scale-engine/'
const REPO_URL = 'https://github.com/hongmaple0820/scale-engine'
const EMAIL = '2496155694@qq.com'

const COMPANION_SPECS = [
  {
    dirName: 'dsh-scale',
    npmName: '@hongmaple0820/dsh-scale',
    hostEn: 'DeepSeek Harness (DSH)',
    hostZh: 'DeepSeek Harness（DSH）',
    standaloneEn: 'Requires peer `@hongmaple0820/scale-engine >=0.55.0` (auto-installed by npm 7+; on pnpm/offline environments install it explicitly).',
    standaloneZh: '依赖 `@hongmaple0820/scale-engine >=0.55.0`（npm 7+ 自动连带安装；pnpm / 离线环境请显式一并安装）。',
    overviewEn: 'Native DSH governance plugin attaching five bridges (`tools/pre-execute` Shield, `systemPrompt.context` Cortex, `tools/post-execute` Evidence, 11 slash commands, and stage Skills) plus a Web client plugin with 41 `mcp__scale__*` tool cards and defensive Dashboard shell slots.',
    overviewZh: '面向 DSH 的原生治理插件：挂接五座桥（`tools/pre-execute` Shield 拦截、`systemPrompt.context` Cortex 本能注入、`tools/post-execute` Evidence 证据链、11 个斜杠命令与阶段 Skills），并附带 Web 客户端插件（41 张 `mcp__scale__*` 工具卡片与防御式 Dashboard 入口插槽）。',
    capabilitiesEn: [
      'Shield bridge (`pwsh -> Bash`, `write -> Write`, `edit -> Edit`, `read -> Read`, `block -> deny`, `warn -> ask`)',
      'Cortex bridge injecting evidence discipline and high-confidence instincts',
      '11 allowlisted slash commands including `/scale-preflight`, `/scale-verify`, `/scale-doctor-env`, and `/scale-dashboard`',
      'Web UI (`./client`) with 41 tool cards and `conversation.session.header.actions` / `sidebar.panellist` shell slots',
    ],
    capabilitiesZh: [
      'Shield 桥接（`pwsh -> Bash`、`write -> Write`、`edit -> Edit`、`read -> Read`，`block -> deny`、`warn -> ask`）',
      'Cortex 桥接注入证据纪律契约与高置信本能',
      '11 个白名单斜杠命令（含 `/scale-preflight`、`/scale-verify`、`/scale-doctor-env` 与 `/scale-dashboard`）',
      'Web 客户端半（`./client`）：41 张工具卡片 + `conversation.session.header.actions` / `sidebar.panellist` 入口插槽',
    ],
    quickInstallEn: 'dsh plugin --profile <your-profile> add @hongmaple0820/dsh-scale\ndsh --profile <your-profile> --dump-config',
    quickInstallZh: 'dsh plugin --profile <your-profile> add @hongmaple0820/dsh-scale\ndsh --profile <your-profile> --dump-config',
    altInstallEn: [
      'With pnpm / non-auto-peer environments: `npm install @hongmaple0820/dsh-scale @hongmaple0820/scale-engine`',
      'Via SCALE CLI: `scale plugin install dsh --apply`',
      'Main engine interactive hub: `npx -y @hongmaple0820/scale-engine@latest`',
    ],
    altInstallZh: [
      'pnpm / 关闭自动 peer 安装环境：`npm install @hongmaple0820/dsh-scale @hongmaple0820/scale-engine`',
      '通过 SCALE CLI 同步：`scale plugin install dsh --apply`',
      '主包交互式向导：`npx -y @hongmaple0820/scale-engine@latest`',
    ],
    configRowsEn: [
      '`projectDir` | `""` (session cwd) | Project root holding `.scale/`',
      '`enableShield` / `enableCortex` / `enableEvidence` / `enableCommands` / `enableSkills` | `true` | Toggle each bridge independently',
      '`evidenceMode` | `"failures-only"` | Use `"all"` to record every tool call',
    ],
    configRowsZh: [
      '`projectDir` | `""`（跟随会话 cwd） | `.scale/` 所在项目根',
      '`enableShield` / `enableCortex` / `enableEvidence` / `enableCommands` / `enableSkills` | `true` | 五座桥独立开关',
      '`evidenceMode` | `"failures-only"` | 设 `"all"` 记录全部工具调用',
    ],
    doctorEn: [
      'Verify config layer loaded: `dsh --profile <your-profile> --dump-config`',
      'If slash commands report `scale CLI not found`, install `@hongmaple0820/scale-engine` alongside `@hongmaple0820/dsh-scale`.',
      'Check environment & ABI via main engine: `scale doctor env --json`',
      'Uninstall cleanly: `dsh plugin --profile <your-profile> remove @hongmaple0820/dsh-scale` (project `.scale/` evidence stays untouched).',
    ],
    doctorZh: [
      '确认插件层生效：`dsh --profile <your-profile> --dump-config`',
      '若斜杠命令提示 `scale CLI not found`，请在同级安装 `@hongmaple0820/scale-engine` 后重启 DSH。',
      '运行主包环境与 ABI 诊断：`scale doctor env --json`',
      '安全卸载：`dsh plugin --profile <your-profile> remove @hongmaple0820/dsh-scale`（项目 `.scale/` 证据默认保留）。',
    ],
  },
  {
    dirName: 'opencode-scale',
    npmName: '@hongmaple0820/opencode-scale',
    hostEn: 'OpenCode',
    hostZh: 'OpenCode',
    standaloneEn: '100% standalone offline ready — bundles `dist/scale-shield-core.mjs` and workflow skills with zero hardcoded local paths. Uses `~/.scale/kernel/runtime.json` when available.',
    standaloneZh: '100% 可独立离线运行 —— 内置 `dist/scale-shield-core.mjs` 与工作流 Skills，零本机路径泄漏；存在 `~/.scale/kernel/runtime.json` 时自动优先复用共享内核。',
    overviewEn: 'Lightweight OpenCode native Shield plugin (`tool.execute.before`) and bundled governance skills that block destructive shell/edit actions and align OpenCode sessions with SCALE standards.',
    overviewZh: '面向 OpenCode 的原生 Shield 拦截插件（`tool.execute.before`）与随包工作流技能，自动拦截高危命令与受保护路径编辑，并支持离线独立运行。',
    capabilitiesEn: [
      'Native `tool.execute.before` interceptor mapping `bash`/`shell`/`pwsh`/`edit`/`write`/`read`',
      'Shared core kernel (`~/.scale/kernel/runtime.json`) with automatic bundled `dist/scale-shield-core.mjs` fallback',
      'Bundled engineering skills under `dist/skills/`',
      'Zero hardcoded local machine paths in shipped artifacts',
    ],
    capabilitiesZh: [
      '原生 `tool.execute.before` 拦截器，自动映射 `bash`/`shell`/`pwsh`/`edit`/`write`/`read`',
      '优先加载 `~/.scale/kernel/runtime.json` 共享内核，缺失时无缝回退内置 `dist/scale-shield-core.mjs`',
      '随包携带 `dist/skills/` 工程规范技能',
      '产物零本机路径硬编码，任意机器安装即用',
    ],
    quickInstallEn: 'npm install @hongmaple0820/opencode-scale\n# or install & wire opencode.json(c) via SCALE CLI:\nscale plugin install opencode --apply',
    quickInstallZh: 'npm install @hongmaple0820/opencode-scale\n# 或由 SCALE CLI 一键安装并自动接入 opencode.json(c)：\nscale plugin install opencode --apply',
    altInstallEn: [
      'Global engine interactive hub: `npx -y @hongmaple0820/scale-engine@latest`',
      'Portable plugin archive: download `scale-engine-opencode-v<ver>.zip` from GitHub Releases',
    ],
    altInstallZh: [
      '交互式向导：`npx -y @hongmaple0820/scale-engine@latest`',
      '离线 ZIP：从 GitHub Releases 下载 `scale-engine-opencode-v<ver>.zip`',
    ],
    configRowsEn: [
      '`SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | Optional override for shared SCALE kernel location',
      'Fallback core | `./scale-shield-core.mjs` | Automatically loaded when shared kernel is absent',
      'Skills directory | `./skills/` | Shipped workflow skills',
    ],
    configRowsZh: [
      '`SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | 可选：覆盖共享内核指针文件路径',
      '内置离线核心 | `./scale-shield-core.mjs` | 无共享内核时自动回退',
      '随包技能目录 | `./skills/` | 随包附带工作流技能',
    ],
    doctorEn: [
      'Inspect plugin & kernel status: `scale plugin status`',
      'Open full visual Studio in browser: `scale open --dir .`',
      'Uninstall plugin: `scale plugin uninstall opencode --apply` or `npm uninstall @hongmaple0820/opencode-scale`',
    ],
    doctorZh: [
      '查看插件与共享内核状态：`scale plugin status`',
      '在浏览器打开完整可视化 Studio：`scale open --dir .`',
      '卸载：`scale plugin uninstall opencode --apply` 或 `npm uninstall @hongmaple0820/opencode-scale`',
    ],
  },
  {
    dirName: 'magpie-scale',
    npmName: '@hongmaple0820/magpie-scale',
    hostEn: 'Magpie',
    hostZh: 'Magpie',
    standaloneEn: '100% standalone offline ready — built in `portable` mode with bundled `dist/bin/offline/scale-mcp.mjs`, `scale-gate.mjs`, `scale-shield.mjs`, and `ui/dashboard.html`. Zero hardcoded local paths.',
    standaloneZh: '100% 可独立离线运行 —— 采用 `portable` 模式完整内置 `dist/bin/offline/scale-mcp.mjs`、`scale-gate.mjs`、`scale-shield.mjs` 与 `ui/dashboard.html`，零本机路径泄漏。',
    overviewEn: 'SCALE Engine governance plugin, Shield hooks, and SEP-1865 MCP App Studio (`ui://scale/dashboard.html`) packaged specifically for Magpie Library import and standalone execution.',
    overviewZh: '面向 Magpie 的 SCALE 治理、Shield 拦截与 SEP-1865 内嵌 MCP App 面板（`ui://scale/dashboard.html`）插件包，内置离线兜底运行时，支持独立安装使用。',
    capabilitiesEn: [
      'Embedded SEP-1865 MCP App Studio (`dist/ui/dashboard.html` via `ui://scale/dashboard.html`)',
      'Complete portable offline fallbacks under `dist/bin/offline/` (`scale-mcp.mjs`, `scale-gate.mjs`, `scale-shield.mjs`)',
      'Magpie Library manifest (`.claude-plugin/plugin.json`, `magpie-import.json`, `hooks/hooks.json`)',
      'Bundled workflow skills (`dist/skills/`) and official brand SVGs (`dist/assets/`)',
    ],
    capabilitiesZh: [
      '内嵌 SEP-1865 MCP App 统一工作台（`dist/ui/dashboard.html`，资源 `ui://scale/dashboard.html`）',
      '完整内置离线运行时 `dist/bin/offline/`（`scale-mcp.mjs`、`scale-gate.mjs`、`scale-shield.mjs`）',
      'Magpie Library 标准清单（`.claude-plugin/plugin.json`、`magpie-import.json`、`hooks/hooks.json`）',
      '随包技能（`dist/skills/`）与官方品牌矢量资产（`dist/assets/`）',
    ],
    quickInstallEn: 'npm install @hongmaple0820/magpie-scale\n# or install & generate Magpie import bundle via SCALE CLI:\nscale plugin install magpie --apply',
    quickInstallZh: 'npm install @hongmaple0820/magpie-scale\n# 或由 SCALE CLI 一键安装并生成 Magpie 导入配置：\nscale plugin install magpie --apply',
    altInstallEn: [
      'Magpie Library manual import: `magpie library plugin import "<pkgDir>/dist" agents=none`',
      'Global engine interactive hub: `npx -y @hongmaple0820/scale-engine@latest`',
      'Portable plugin archive: download `scale-engine-magpie-v<ver>.zip` from GitHub Releases',
    ],
    altInstallZh: [
      'Magpie Library 手动导入：`magpie library plugin import "<pkgDir>/dist" agents=none`',
      '交互式向导：`npx -y @hongmaple0820/scale-engine@latest`',
      '离线 ZIP：从 GitHub Releases 下载 `scale-engine-magpie-v<ver>.zip`',
    ],
    configRowsEn: [
      '`SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | Optional shared kernel pointer',
      '`SCALE_DIR` | `.scale` | Project governance state directory',
      'Offline fallback | `./bin/offline/scale-mcp.mjs` | Bundled automatically for standalone installs',
    ],
    configRowsZh: [
      '`SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | 可选：共享内核指针路径',
      '`SCALE_DIR` | `.scale` | 项目治理状态目录',
      '离线回退入口 | `./bin/offline/scale-mcp.mjs` | 独立安装时自动启用',
    ],
    doctorEn: [
      'Check plugin & shared kernel status: `scale plugin status`',
      'Fallback browser Studio if host disables MCP App iframe: `scale open --dir .`',
      'Uninstall cleanly: `scale plugin uninstall magpie --apply` or `npm uninstall @hongmaple0820/magpie-scale`',
    ],
    doctorZh: [
      '查看插件与内核状态：`scale plugin status`',
      '若宿主未开启 MCP App 面板渲染，回退浏览器打开：`scale open --dir .`',
      '卸载：`scale plugin uninstall magpie --apply` 或 `npm uninstall @hongmaple0820/magpie-scale`',
    ],
  },
]

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function buildPreviewSvg(spec, version, lang) {
  const isZh = lang === 'zh'
  const title = isZh
    ? `${spec.npmName} v${version} — ${spec.hostZh} 插件示意图`
    : `${spec.npmName} v${version} — ${spec.hostEn} Plugin (Schematic)`
  const subtitle = isZh
    ? '结构示意图 · 共享内核 + 安全回退 · 实际界面跟随宿主主题与语言自适应'
    : 'Schematic Diagram · Shared Kernel + Fallback · Live UI adapts to host theme & locale'
  const items = isZh ? spec.capabilitiesZh : spec.capabilitiesEn
  const rows = items.map((line, i) => {
    const y = 132 + i * 74
    const clean = line.replace(/`/g, '').slice(0, isZh ? 56 : 86)
    return [
      `<rect x="40" y="${y}" width="880" height="58" rx="8" fill="#ffffff" stroke="#cfc6b2" stroke-width="1.2"/>`,
      `<rect x="52" y="${y + 15}" width="28" height="28" rx="6" fill="#1b4336"/>`,
      `<text x="66" y="${y + 34}" text-anchor="middle" font-family="ui-monospace,Consolas,monospace" font-size="13" fill="#f4efe3">0${i + 1}</text>`,
      `<text x="96" y="${y + 34}" font-family="sans-serif" font-size="13" fill="#1c2b25">${clean}</text>`,
    ].join('\n  ')
  }).join('\n  ')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 470" width="960" height="470" role="img" aria-label="${title}">
  <rect width="960" height="470" fill="#f4efe3"/>
  <rect x="18" y="18" width="924" height="434" rx="14" fill="#ece5d5" stroke="#cfc6b2" stroke-width="1.5"/>
  <text x="40" y="60" font-family="Georgia,serif" font-size="22" font-weight="700" fill="#1c2b25">${title}</text>
  <text x="40" y="88" font-family="ui-monospace,Consolas,monospace" font-size="12" fill="#1b4336">${subtitle}</text>
  <line x1="40" y1="108" x2="920" y2="108" stroke="#cfc6b2" stroke-width="1"/>
  ${rows}
  <text x="40" y="438" font-family="ui-monospace,Consolas,monospace" font-size="11" fill="#4b5a53">SCALE Engine · by 鸿枫 (hongmaple) · Community License v2.0</text>
  <text x="920" y="438" text-anchor="end" font-family="ui-monospace,Consolas,monospace" font-size="11" fill="#1b4336">${PROJECT_SITE}</text>
</svg>
`
}

function buildEnglishReadme(spec, version) {
  return `# \`${spec.npmName}\`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **Author:** 鸿枫 / [hongmaple](${AUTHOR_SITE}) · **Upstream:** [github.com/hongmaple0820/scale-engine](${REPO_URL})  
> **License:** [SCALE Engine Community License v2.0](LICENSE) (published artifacts free including commercial use; commercial source redistribution requires authorization)  
> **Author Website:** ${AUTHOR_SITE} · **Project Website:** ${PROJECT_SITE} · **Commercial Licensing:** \`${EMAIL}\`

![${spec.npmName} Schematic Diagram](assets/preview-en.svg)

> *Schematic Diagram — Actual UI adapts to your host theme and locale.*

## Overview

\`${spec.npmName}\` (\`v${version}\`) — ${spec.overviewEn}

- **Standalone Compatibility:** ${spec.standaloneEn}

## Capabilities

${spec.capabilitiesEn.map(item => `- ${item}`).join('\n')}

## Quick Start

\`\`\`bash
${spec.quickInstallEn}
\`\`\`

## Installation

${spec.altInstallEn.map(item => `- ${item}`).join('\n')}

## Configuration & Data

| Key / Path | Default | Purpose |
| :--- | :--- | :--- |
${spec.configRowsEn.map(row => `| ${row} |`).join('\n')}

## Diagnostics & Troubleshooting

${spec.doctorEn.map(item => `- ${item}`).join('\n')}

## Internationalization

- Bilingual package docs: \`README.md\` (English) and \`README.zh-CN.md\` (Simplified Chinese).
- Embedded Studio and CLI respect host locale and \`NO_COLOR=1\` / \`--json\` outputs.

## Community

- **Copyright:** \`Copyright 2026 鸿枫 (hongmaple)\`
- **Author Website (Knowledge Base & More Products):** ${AUTHOR_SITE}
- **Project Website:** ${PROJECT_SITE}
- **Commercial Licensing:** \`${EMAIL}\` · **WeChat / QQ:** \`mapleCx330\` / \`2496155694\` · **QQ Group:** \`628043364\` (technical discussion only)
- **X (Twitter):** https://x.com/hongmaple0820 · **Bilibili:** https://space.bilibili.com/435181713
- **WeChat Official Account:** 鸿枫技术栈

<img src="assets/wechat-public.jpg" alt="WeChat Official Account: 鸿枫技术栈" width="180">

If this plugin helps your workflow, a Star on [github.com/hongmaple0820/scale-engine](${REPO_URL}) is warmly appreciated.
`
}

function buildChineseReadme(spec, version) {
  return `# \`${spec.npmName}\`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **作者**：鸿枫 / [hongmaple](${AUTHOR_SITE}) · **上游仓库**：[github.com/hongmaple0820/scale-engine](${REPO_URL})  
> **许可证**：[SCALE Engine Community License v2.0](LICENSE)（制品免费含商用 · 源码商用需授权）  
> **作者官网**：${AUTHOR_SITE} · **项目官网**：${PROJECT_SITE} · **商业授权**：\`${EMAIL}\`

![${spec.npmName} 结构示意图](assets/preview-zh.svg)

> *结构示意图 —— 实际界面与工具卡片跟随宿主主题与语言自适应。*

## 插件阐述

\`${spec.npmName}\`（当前 \`v${version}\`）— ${spec.overviewZh}

- **独立安装说明**：${spec.standaloneZh}

## 核心能力

${spec.capabilitiesZh.map(item => `- ${item}`).join('\n')}

## 快速上手

\`\`\`bash
${spec.quickInstallZh}
\`\`\`

## 安装方式

${spec.altInstallZh.map(item => `- ${item}`).join('\n')}

## 配置与数据

| 配置项 / 路径 | 默认值 | 说明 |
| :--- | :--- | :--- |
${spec.configRowsZh.map(row => `| ${row} |`).join('\n')}

## 自检与排查

${spec.doctorZh.map(item => `- ${item}`).join('\n')}

## 国际化

- 随包提供 \`README.md\`（英文）与 \`README.zh-CN.md\`（简体中文）互链。
- 内嵌面板与 CLI 均支持中英双语、\`NO_COLOR=1\` 与 \`--json\` 纯净输出。

## 社区

- **版权归属**：\`Copyright 2026 鸿枫 (hongmaple)\`
- **作者官网（公开知识库 & 更多产品）**：${AUTHOR_SITE}
- **项目官网**：${PROJECT_SITE}
- **商业授权邮箱**：\`${EMAIL}\` · **微信号 / QQ 号**：\`mapleCx330\` / \`2496155694\` · **QQ 技术交流群**：\`628043364\`（仅限技术交流）
- **X (Twitter)**：https://x.com/hongmaple0820 · **B 站**：https://space.bilibili.com/435181713
- **微信公众号**：「鸿枫技术栈」

<img src="assets/wechat-public.jpg" alt="微信公众号：鸿枫技术栈" width="180">

如果这套插件帮你省下了工程治理与排障时间，欢迎前往 [github.com/hongmaple0820/scale-engine](${REPO_URL}) 点一个 Star。
`
}

export function buildOrCheckCompanionDocs(root = process.cwd(), { check = false } = {}) {
  const errors = []
  const licenseSrc = join(root, 'LICENSE')
  const qrSrc = join(root, 'docs', 'assets', 'wechat-public.jpg')
  const hasLicense = existsSync(licenseSrc)
  const hasQr = existsSync(qrSrc)
  const licenseBytes = hasLicense ? readFileSync(licenseSrc) : null
  const qrBytes = hasQr ? readFileSync(qrSrc) : null
  let checkedFiles = 0

  for (const spec of COMPANION_SPECS) {
    const pkgDir = join(root, 'packages', spec.dirName)
    const pkgJsonPath = join(pkgDir, 'package.json')
    if (!existsSync(pkgJsonPath)) {
      if (!check) continue
      errors.push(`packages/${spec.dirName}/package.json: missing companion package manifest`)
      continue
    }
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'))
    const version = String(pkg.version || '0.1.0')
    const outputs = [
      { rel: `packages/${spec.dirName}/README.md`, content: Buffer.from(buildEnglishReadme(spec, version), 'utf-8') },
      { rel: `packages/${spec.dirName}/README.zh-CN.md`, content: Buffer.from(buildChineseReadme(spec, version), 'utf-8') },
      { rel: `packages/${spec.dirName}/assets/preview-en.svg`, content: Buffer.from(buildPreviewSvg(spec, version, 'en'), 'utf-8') },
      { rel: `packages/${spec.dirName}/assets/preview-zh.svg`, content: Buffer.from(buildPreviewSvg(spec, version, 'zh'), 'utf-8') },
    ]
    if (licenseBytes) {
      outputs.push({ rel: `packages/${spec.dirName}/LICENSE`, content: licenseBytes })
    }
    if (qrBytes) {
      outputs.push({ rel: `packages/${spec.dirName}/assets/wechat-public.jpg`, content: qrBytes })
    }

    for (const out of outputs) {
      checkedFiles += 1
      const target = join(root, out.rel)
      if (check) {
        if (!existsSync(target)) {
          errors.push(`${out.rel}: missing generated companion doc/asset (run node scripts/release/build-companion-docs.mjs)`)
        } else if (sha256(readFileSync(target)) !== sha256(out.content)) {
          errors.push(`${out.rel}: stale companion doc/asset (run node scripts/release/build-companion-docs.mjs)`)
        }
      } else {
        mkdirSync(join(target, '..'), { recursive: true })
        if (out.rel.endsWith('LICENSE') && hasLicense) copyFileSync(licenseSrc, target)
        else if (out.rel.endsWith('wechat-public.jpg') && hasQr) copyFileSync(qrSrc, target)
        else writeFileSync(target, out.content)
      }
    }
  }

  return { ok: errors.length === 0, errors, checkedFiles, packages: COMPANION_SPECS.length }
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === pathToFileURL(currentFile).href) {
  const check = process.argv.includes('--check')
  const res = buildOrCheckCompanionDocs(process.cwd(), { check })
  if (!res.ok) {
    process.stderr.write(`[companion-docs] FAIL (${res.errors.length} issues):\n`)
    for (const e of res.errors) process.stderr.write(`  - ${e}\n`)
    process.exit(1)
  }
  process.stdout.write(`[companion-docs] ${check ? 'CHECK PASS' : 'GENERATED'} (${res.checkedFiles} files across ${res.packages} companion packages)\n`)
}
