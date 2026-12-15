# @hongmaple0820/magpie-scale

SCALE Engine governance, Shield hooks & SEP-1865 MCP App Studio plugin for Magpie, powered by the shared core kernel (`~/.scale/kernel/runtime.json`) with automatic offline bundle fallback.

## Install

```bash
npm install @hongmaple0820/magpie-scale
# or via SCALE CLI:
scale plugin install magpie --apply
```

## Features

- **Shared Core Kernel**: Thin-shell MCP and gate bridges resolve `~/.scale/kernel/runtime.json` and automatically fall back to `./offline/scale-mcp.mjs` when offline.
- **Magpie Library Integration**: Includes `.claude-plugin/plugin.json`, `magpie-import.json`, Shield hooks, and SEP-1865 Studio entrypoint.
- **Bundled Skills**: Includes SCALE workflow skills under `dist/skills`.

## Author & Contact

- 作者：**鸿枫 / hongmaple**（版权：鸿枫 (hongmaple)）
- 官网：https://scale-os.hongmaple.top/
- 商业授权邮箱：2496155694@qq.com
- 微信：`mapleCx330` · QQ：`2496155694`
- 技术交流 QQ 群：`628043364`（仅限技术交流，商业授权请走邮箱、官网或联系作者微信/QQ）
- X (Twitter)：https://x.com/hongmaple0820
- B 站（Bilibili）：https://space.bilibili.com/435181713
