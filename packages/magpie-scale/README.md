# `@hongmaple0820/magpie-scale`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **Author:** 鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **Upstream:** [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)  
> **License:** [SCALE Engine Community License v2.0](LICENSE) (published artifacts free including commercial use; commercial source redistribution requires authorization)  
> **Author Website:** https://scale-os.hongmaple.top/ · **Project Website:** https://hongmaple0820.github.io/scale-engine/ · **Commercial Licensing:** `2496155694@qq.com`

![@hongmaple0820/magpie-scale Schematic Diagram](assets/preview-en.svg)

> *Schematic Diagram — Actual UI adapts to your host theme and locale.*

## Overview

`@hongmaple0820/magpie-scale` (`v0.1.1`) — SCALE Engine governance plugin, Shield hooks, and SEP-1865 MCP App Studio (`ui://scale/dashboard.html`) packaged specifically for Magpie Library import and standalone execution.

- **Standalone Compatibility:** 100% standalone offline ready — built in `portable` mode with bundled `dist/bin/offline/scale-mcp.mjs`, `scale-gate.mjs`, `scale-shield.mjs`, and `ui/dashboard.html`. Zero hardcoded local paths.

## Capabilities

- Embedded SEP-1865 MCP App Studio (`dist/ui/dashboard.html` via `ui://scale/dashboard.html`)
- Complete portable offline fallbacks under `dist/bin/offline/` (`scale-mcp.mjs`, `scale-gate.mjs`, `scale-shield.mjs`)
- Magpie Library manifest (`.claude-plugin/plugin.json`, `magpie-import.json`, `hooks/hooks.json`)
- Bundled workflow skills (`dist/skills/`) and official brand SVGs (`dist/assets/`)

## Quick Start

```bash
npm install @hongmaple0820/magpie-scale
# or install & generate Magpie import bundle via SCALE CLI:
scale plugin install magpie --apply
```

## Installation

- Magpie Library manual import: `magpie library plugin import "<pkgDir>/dist" agents=none`
- Global engine interactive hub: `npx -y @hongmaple0820/scale-engine@latest`
- Portable plugin archive: download `scale-engine-magpie-v<ver>.zip` from GitHub Releases

## Configuration & Data

| Key / Path | Default | Purpose |
| :--- | :--- | :--- |
| `SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | Optional shared kernel pointer |
| `SCALE_DIR` | `.scale` | Project governance state directory |
| Offline fallback | `./bin/offline/scale-mcp.mjs` | Bundled automatically for standalone installs |

## Diagnostics & Troubleshooting

- Check plugin & shared kernel status: `scale plugin status`
- Fallback browser Studio if host disables MCP App iframe: `scale open --dir .`
- Uninstall cleanly: `scale plugin uninstall magpie --apply` or `npm uninstall @hongmaple0820/magpie-scale`

## Internationalization

- Bilingual package docs: `README.md` (English) and `README.zh-CN.md` (Simplified Chinese).
- Embedded Studio and CLI respect host locale and `NO_COLOR=1` / `--json` outputs.

## Community

- **Copyright:** `Copyright 2026 鸿枫 (hongmaple)`
- **Author Website (Knowledge Base & More Products):** https://scale-os.hongmaple.top/
- **Project Website:** https://hongmaple0820.github.io/scale-engine/
- **Commercial Licensing:** `2496155694@qq.com` · **WeChat / QQ:** `mapleCx330` / `2496155694` · **QQ Group:** `628043364` (technical discussion only)
- **X (Twitter):** https://x.com/hongmaple0820 · **Bilibili:** https://space.bilibili.com/435181713
- **WeChat Official Account:** 鸿枫技术栈

<img src="assets/wechat-public.jpg" alt="WeChat Official Account: 鸿枫技术栈" width="180">

If this plugin helps your workflow, a Star on [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine) is warmly appreciated.
