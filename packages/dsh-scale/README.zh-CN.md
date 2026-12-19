# `@hongmaple0820/dsh-scale`

**[English](README.md) · [简体中文](README.zh-CN.md)**

> **作者**：鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **上游仓库**：[github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)  
> **许可证**：[SCALE Engine Community License v2.0](LICENSE)（制品免费含商用 · 源码商用需授权）  
> **作者官网**：https://scale-os.hongmaple.top/ · **项目官网**：https://hongmaple0820.github.io/scale-engine/ · **商业授权**：`2496155694@qq.com`

![@hongmaple0820/dsh-scale 结构示意图](assets/preview-zh.svg)

> *结构示意图 —— 实际界面与工具卡片跟随宿主主题与语言自适应。*

## 插件阐述

`@hongmaple0820/dsh-scale`（当前 `v0.1.4`）— 面向 DSH 的原生治理插件：挂接五座桥（`tools/pre-execute` Shield 拦截、`systemPrompt.context` Cortex 本能注入、`tools/post-execute` Evidence 证据链、11 个斜杠命令与阶段 Skills），并附带 Web 客户端插件（41 张 `mcp__scale__*` 工具卡片与防御式 Dashboard 入口插槽）。

- **独立安装说明**：依赖 `@hongmaple0820/scale-engine >=0.55.0`（npm 7+ 自动连带安装；pnpm / 离线环境请显式一并安装）。

## 核心能力

- Shield 桥接（`pwsh -> Bash`、`write -> Write`、`edit -> Edit`、`read -> Read`，`block -> deny`、`warn -> ask`）
- Cortex 桥接注入证据纪律契约与高置信本能
- 11 个白名单斜杠命令（含 `/scale-preflight`、`/scale-verify`、`/scale-doctor-env` 与 `/scale-dashboard`）
- Web 客户端半（`./client`）：41 张工具卡片 + `conversation.session.header.actions` / `sidebar.panellist` 入口插槽

## 快速上手

```bash
dsh plugin --profile <your-profile> add @hongmaple0820/dsh-scale
dsh --profile <your-profile> --dump-config
```

## 安装方式

- pnpm / 关闭自动 peer 安装环境：`npm install @hongmaple0820/dsh-scale @hongmaple0820/scale-engine`
- 通过 SCALE CLI 同步：`scale plugin install dsh --apply`
- 主包交互式向导：`npx -y @hongmaple0820/scale-engine@latest`

## 配置与数据

| 配置项 / 路径 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `projectDir` | `""`（跟随会话 cwd） | `.scale/` 所在项目根 |
| `enableShield` / `enableCortex` / `enableEvidence` / `enableCommands` / `enableSkills` | `true` | 五座桥独立开关 |
| `evidenceMode` | `"failures-only"` | 设 `"all"` 记录全部工具调用 |

## 自检与排查

- 确认插件层生效：`dsh --profile <your-profile> --dump-config`
- 若斜杠命令提示 `scale CLI not found`，请在同级安装 `@hongmaple0820/scale-engine` 后重启 DSH。
- 运行主包环境与 ABI 诊断：`scale doctor env --json`
- 安全卸载：`dsh plugin --profile <your-profile> remove @hongmaple0820/dsh-scale`（项目 `.scale/` 证据默认保留）。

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
