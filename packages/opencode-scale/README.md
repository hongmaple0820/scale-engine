# `@hongmaple0820/opencode-scale`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **Author:** 鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **Upstream:** [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)  
> **License:** [SCALE Engine Community License v2.0](LICENSE) (published artifacts free including commercial use; commercial source redistribution requires authorization)  
> **Author Website:** https://scale-os.hongmaple.top/ · **Project Website:** https://hongmaple0820.github.io/scale-engine/ · **Commercial Licensing:** `2496155694@qq.com`

![@hongmaple0820/opencode-scale Schematic Diagram](assets/preview-en.svg)

> *Schematic Diagram — Actual UI adapts to your host theme and locale.*

## Overview

`@hongmaple0820/opencode-scale` (`v0.1.1`) — Lightweight OpenCode native Shield plugin (`tool.execute.before`) and bundled governance skills that block destructive shell/edit actions and align OpenCode sessions with SCALE standards.

- **Standalone Compatibility:** 100% standalone offline ready — bundles `dist/scale-shield-core.mjs` and workflow skills with zero hardcoded local paths. Uses `~/.scale/kernel/runtime.json` when available.

## Capabilities

- Native `tool.execute.before` interceptor mapping `bash`/`shell`/`pwsh`/`edit`/`write`/`read`
- Shared core kernel (`~/.scale/kernel/runtime.json`) with automatic bundled `dist/scale-shield-core.mjs` fallback
- Bundled engineering skills under `dist/skills/`
- Zero hardcoded local machine paths in shipped artifacts

## Quick Start

```bash
npm install @hongmaple0820/opencode-scale
# or install & wire opencode.json(c) via SCALE CLI:
scale plugin install opencode --apply
```

## Installation

- Global engine interactive hub: `npx -y @hongmaple0820/scale-engine@latest`
- Portable plugin archive: download `scale-engine-opencode-v<ver>.zip` from GitHub Releases

## Configuration & Data

| Key / Path | Default | Purpose |
| :--- | :--- | :--- |
| `SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | Optional override for shared SCALE kernel location |
| Fallback core | `./scale-shield-core.mjs` | Automatically loaded when shared kernel is absent |
| Skills directory | `./skills/` | Shipped workflow skills |

## Diagnostics & Troubleshooting

- Inspect plugin & kernel status: `scale plugin status`
- Open full visual Studio in browser: `scale open --dir .`
- Uninstall plugin: `scale plugin uninstall opencode --apply` or `npm uninstall @hongmaple0820/opencode-scale`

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
