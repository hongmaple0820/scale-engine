# `@hongmaple0820/opencode-scale`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **作者**：鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **上游仓库**：[github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)  
> **许可证**：[SCALE Engine Community License v2.0](LICENSE)（制品免费含商用 · 源码商用需授权）  
> **作者官网**：https://scale-os.hongmaple.top/ · **项目官网**：https://hongmaple0820.github.io/scale-engine/ · **商业授权**：`2496155694@qq.com`

![@hongmaple0820/opencode-scale 结构示意图](assets/preview-zh.svg)

> *结构示意图 —— 实际界面与工具卡片跟随宿主主题与语言自适应。*

## 插件阐述

`@hongmaple0820/opencode-scale`（当前 `v0.1.1`）— 面向 OpenCode 的原生 Shield 拦截插件（`tool.execute.before`）与随包工作流技能，自动拦截高危命令与受保护路径编辑，并支持离线独立运行。

- **独立安装说明**：100% 可独立离线运行 —— 内置 `dist/scale-shield-core.mjs` 与工作流 Skills，零本机路径泄漏；存在 `~/.scale/kernel/runtime.json` 时自动优先复用共享内核。

## 核心能力

- 原生 `tool.execute.before` 拦截器，自动映射 `bash`/`shell`/`pwsh`/`edit`/`write`/`read`
- 优先加载 `~/.scale/kernel/runtime.json` 共享内核，缺失时无缝回退内置 `dist/scale-shield-core.mjs`
- 随包携带 `dist/skills/` 工程规范技能
- 产物零本机路径硬编码，任意机器安装即用

## 快速上手

```bash
npm install @hongmaple0820/opencode-scale
# 或由 SCALE CLI 一键安装并自动接入 opencode.json(c)：
scale plugin install opencode --apply
```

## 安装方式

- 交互式向导：`npx -y @hongmaple0820/scale-engine@latest`
- 离线 ZIP：从 GitHub Releases 下载 `scale-engine-opencode-v<ver>.zip`

## 配置与数据

| 配置项 / 路径 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `SCALE_KERNEL_POINTER` | `~/.scale/kernel/runtime.json` | 可选：覆盖共享内核指针文件路径 |
| 内置离线核心 | `./scale-shield-core.mjs` | 无共享内核时自动回退 |
| 随包技能目录 | `./skills/` | 随包附带工作流技能 |

## 自检与排查

- 查看插件与共享内核状态：`scale plugin status`
- 在浏览器打开完整可视化 Studio：`scale open --dir .`
- 卸载：`scale plugin uninstall opencode --apply` 或 `npm uninstall @hongmaple0820/opencode-scale`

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
