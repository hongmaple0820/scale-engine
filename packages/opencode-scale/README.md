# @hongmaple0820/opencode-scale

SCALE Engine Shield & workflow governance plugin for OpenCode, powered by the shared core kernel (`~/.scale/kernel/runtime.json`) with automatic offline bundle fallback.

## Install

```bash
npm install @hongmaple0820/opencode-scale
# or via SCALE CLI (installs plugin + connects opencode.json(c)):
scale plugin install opencode --apply
```

## Features

- **Shared Core Kernel**: Thin-shell plugin resolves the unified local SCALE Engine kernel in `~/.scale/kernel/runtime.json`, falling back automatically to the bundled offline shield runtime if the shared kernel is unavailable.
- **OpenCode Shield Hook**: `dist/scale-shield.mjs` intercepts risky tool invocations and enforces SCALE craftsmanship and workflow gates.
- **Bundled Skills**: Includes SCALE workflow skills under `dist/skills`.

## Author & Contact

- 作者：**鸿枫 / hongmaple**（版权：鸿枫 (hongmaple)）
- 官网：https://scale-os.hongmaple.top/
- 商业授权邮箱：2496155694@qq.com
- 微信：`mapleCx330` · QQ：`2496155694`
- 技术交流 QQ 群：`628043364`（仅限技术交流，商业授权请走邮箱、官网或联系作者微信/QQ）
- X (Twitter)：https://x.com/hongmaple0820
- B 站（Bilibili）：https://space.bilibili.com/435181713
