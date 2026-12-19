# `@hongmaple0820/magpie-scale`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **作者**：鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **上游仓库**：[github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)  
> **许可证**：[SCALE Engine Community License v2.0](LICENSE)（制品免费含商用 · 源码商用需授权）  
> **作者官网**：https://scale-os.hongmaple.top/ · **项目官网**：https://hongmaple0820.github.io/scale-engine/ · **商业授权**：`2496155694@qq.com`

![@hongmaple0820/magpie-scale 结构示意图](assets/preview-zh.svg)

> *结构示意图 —— 实际界面与工具卡片跟随宿主主题与语言自适应。*

## 插件阐述

`@hongmaple0820/magpie-scale`（当前 `v0.1.1`）— 面向 Magpie 的 SCALE 治理、Shield 拦截与 SEP-1865 内嵌 MCP App 面板（`ui://scale/dashboard.html`）插件包，内置离线兜底运行时，支持独立安装使用。

- **独立安装说明**：100% 可独立离线运行 —— 采用 `portable` 模式完整内置 `dist/bin/offline/scale-mcp.mjs`、`scale-gate.mjs`、`scale-shield.mjs` 与 `ui/dashboard.html`，零本机路径泄漏。

## 核心能力

- 内嵌 SEP-1865 MCP App 统一工作台（`dist/ui/dashboard.html`，资源 `ui://scale/dashboard.html`）
- 完整内置离线运行时 `dist/bin/offline/`（`scale-mcp.mjs`、`scale-gate.mjs`、`scale-shield.mjs`）
- Magpie Library 标准清单（`.claude-plugin/plugin.json`、`magpie-import.json`、`hooks/hooks.json`）
- 随包技能（`dist/skills/`）与官方品牌矢量资产（`dist/assets/`）

## 快速上手

```bash
npm install @hongmaple0820/magpie-scale
# 或由 SCALE CLI 一键安装并生成 Magpie 导入配置：
scale plugin install magpie --apply
```

## 安装方式

- Magpie Library 手动导入：`magpie library plugin import "<pkgDir>/dist" agents=none`
- 交互式向导：`npx -y @hongmaple0820/scale-engine@latest`
- 离线 ZIP：从 GitHub Releases 下载 `scale-engine-magpie-v<ver>.zip`

## 配置与数据

| 配置项 / 路径 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | 可选：共享内核指针路径 |
| `SCALE_DIR` | `.scale` | 项目治理状态目录 |
| 离线回退入口 | `./bin/offline/scale-mcp.mjs` | 独立安装时自动启用 |

## 自检与排查

- 查看插件与内核状态：`scale plugin status`
- 若宿主未开启 MCP App 面板渲染，回退浏览器打开：`scale open --dir .`
- 卸载：`scale plugin uninstall magpie --apply` 或 `npm uninstall @hongmaple0820/magpie-scale`

## 国际化

- 随包提供 `README.md`（英文）与 `README.zh-CN.md`（简体中文）互链。
- 内嵌面板与 CLI 均支持中英双语、`NO_COLOR=1` 与 `--json` 纯净输出。

## 社区

- **版权归属**：`Copyright 2026 鸿枫 (hongmaple)`
- **作者官网（公开知识库 & 更多产品）**：https://scale-os.hongmaple.top/
- **项目官网**：https://hongmaple0820.github.io/scale-engine/
- **商业授权邮箱**：`2496155694@qq.com` · **微信号 / QQ 号**：`mapleCx330` / `2496155694` · **QQ 技术交流群**：`628043364`（仅限技术交流）
- **X (Twitter)**：https://x.com/hongmaple0820 · **B 站**：https://space.bilibili.com/435181713
- **微信公众号**：「鸿枫技术栈」

<img src="assets/wechat-public.jpg" alt="微信公众号：鸿枫技术栈" width="180">

如果这套插件帮你省下了工程治理与排障时间，欢迎前往 [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine) 点一个 Star。
