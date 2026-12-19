# `@hongmaple0820/dsh-scale`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **Author:** 鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **Upstream:** [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)  
> **License:** [SCALE Engine Community License v2.0](LICENSE) (published artifacts free including commercial use; commercial source redistribution requires authorization)  
> **Author Website:** https://scale-os.hongmaple.top/ · **Project Website:** https://hongmaple0820.github.io/scale-engine/ · **Commercial Licensing:** `2496155694@qq.com`

![@hongmaple0820/dsh-scale Schematic Diagram](assets/preview-en.svg)

> *Schematic Diagram — Actual UI adapts to your host theme and locale.*

## Overview

`@hongmaple0820/dsh-scale` (`v0.1.4`) — Native DSH governance plugin attaching five bridges (`tools/pre-execute` Shield, `systemPrompt.context` Cortex, `tools/post-execute` Evidence, 11 slash commands, and stage Skills) plus a Web client plugin with 41 `mcp__scale__*` tool cards and defensive Dashboard shell slots.

- **Standalone Compatibility:** Requires peer `@hongmaple0820/scale-engine >=0.55.0` (auto-installed by npm 7+; on pnpm/offline environments install it explicitly).

## Capabilities

- Shield bridge (`pwsh -> Bash`, `write -> Write`, `edit -> Edit`, `read -> Read`, `block -> deny`, `warn -> ask`)
- Cortex bridge injecting evidence discipline and high-confidence instincts
- 11 allowlisted slash commands including `/scale-preflight`, `/scale-verify`, `/scale-doctor-env`, and `/scale-dashboard`
- Web UI (`./client`) with 41 tool cards and `conversation.session.header.actions` / `sidebar.panellist` shell slots

## Quick Start

```bash
dsh plugin --profile <your-profile> add @hongmaple0820/dsh-scale
dsh --profile <your-profile> --dump-config
```

## Installation

- With pnpm / non-auto-peer environments: `npm install @hongmaple0820/dsh-scale @hongmaple0820/scale-engine`
- Via SCALE CLI: `scale plugin install dsh --apply`
- Main engine interactive hub: `npx -y @hongmaple0820/scale-engine@latest`

## Configuration & Data

| Key / Path | Default | Purpose |
| :--- | :--- | :--- |
| `projectDir` | `""` (session cwd) | Project root holding `.scale/` |
| `enableShield` / `enableCortex` / `enableEvidence` / `enableCommands` / `enableSkills` | `true` | Toggle each bridge independently |
| `evidenceMode` | `"failures-only"` | Use `"all"` to record every tool call |

## Diagnostics & Troubleshooting

- Verify config layer loaded: `dsh --profile <your-profile> --dump-config`
- If slash commands report `scale CLI not found`, install `@hongmaple0820/scale-engine` alongside `@hongmaple0820/dsh-scale`.
- Check environment & ABI via main engine: `scale doctor env --json`
- Uninstall cleanly: `dsh plugin --profile <your-profile> remove @hongmaple0820/dsh-scale` (project `.scale/` evidence stays untouched).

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
