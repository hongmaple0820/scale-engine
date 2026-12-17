# SCALE 引擎

> 把工作流门禁、证据链与技能编排变成可执行的 AI 治理引擎。

**作者：** 鸿枫 / hongmaple · [https://scale-os.hongmaple.top/](https://scale-os.hongmaple.top/) · 2496155694@qq.com

[简体中文](LISTING.md) · [在线文档](https://github.com/hongmaple0820/scale-engine#readme) · [使用教程](https://github.com/hongmaple0820/scale-engine/blob/master/docs/guides/GETTING_STARTED.md) · [GitHub](https://github.com/hongmaple0820/scale-engine)

[![License](https://img.shields.io/badge/License-SEE_LICENSE_IN_LICENSE-10b981.svg)](https://github.com/hongmaple0820/scale-engine/blob/master/LICENSE)
[![i18n](https://img.shields.io/badge/i18n-zh_%7C_en-0ea5e9.svg)](https://github.com/hongmaple0820/scale-engine#readme)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D_22-339933.svg)](https://nodejs.org/)
[![Star](https://img.shields.io/badge/GitHub_Star-scale--engine-f59e0b.svg)](https://github.com/hongmaple0820/scale-engine)

## 这是什么

SCALE Engine 是可执行的 AI Agent 治理引擎：用状态机编排工作流、以硬门禁固化质量规则（tsc / ESLint / Shield / 测试）、用持续进化引擎沉淀规则，并产出可追溯的 HTML 证据工件。它把「先查现状再改、未验证不宣称通过」这类原则从口头约定变成机器可执行的关卡，让多 Agent 协作有章可循。原为上游 yeachan-heo/scale-engine，本仓库为鸿枫 / hongmaple 维护分支。

## 为什么用它

- FSM 工作流编排：BASIC / TDD / BUG_FIX / SECURITY_AUDIT 等 10+ 流程
- 硬门禁：把规则固化到 tsc / ESLint / Shield / 测试，而非口头约定
- 8 个专家 Agent + 10 个可复用 Skill + 9 类风险检测器
- 持续进化：cortex evolve / extract / inject 沉淀团队规则
- 可追溯证据：产出 HTML 工件，验证结果留痕

## 插件一览

### SCALE 引擎 `scale-engine`

> 给 AI Agent 装上工作流、硬门禁与证据链。

SCALE Engine 提供可执行的工作流治理：FSM 状态机驱动开发流程，Shield 钩子在工具调用前后拦截风险，verify / release 门禁按 profile 校验质量，cortex 持续进化抽取并注入规则，全程产出可追溯工件。适用于 Claude Code、Codex、Cursor、Gemini 等宿主。

- **能力**：FSM 工作流与 10+ 预设流程 · Shield 钩子与 verify / release 门禁 · 8 Agent / 10 Skill / 9 检测器与 cortex 进化
- **规模**：8 Agent · 10 Skill · 9 检测器
- **分类**：开发工具
- **npm**：`@hongmaple0820/scale-engine` · [文档](../README.md)

## 快速开始

1. 要求：Node.js >= 22.12.0 / npm 或兼容包管理器 / npm or compatible package manager
2. 安装：`npm i @hongmaple0820/scale-engine` （或按需安装单个插件）
3. 按 [教程](https://github.com/hongmaple0820/scale-engine/blob/master/docs/guides/GETTING_STARTED.md) 接入你的 Agent 宿主。

## 社区 / Community

- **开源协议**：[SEE LICENSE IN LICENSE](https://github.com/hongmaple0820/scale-engine/blob/master/LICENSE)
- **知识库**：[https://github.com/hongmaple0820/scale-engine#readme](https://github.com/hongmaple0820/scale-engine#readme)
- **问题反馈**：[https://github.com/hongmaple0820/scale-engine/issues](https://github.com/hongmaple0820/scale-engine/issues)
- **微信公众号**：鸿枫技术栈 · **微信**：mapleCx330 · **QQ**：2496155694（群 628043364，仅限技术交流）
- **Bilibili**：https://space.bilibili.com/435181713 · **X**：https://x.com/hongmaple0820

> ⭐ **如果 SCALE 帮你把规范落了地，欢迎去仓库点一个 Star ⭐ —— 这是作者继续维护的最大动力。**

> [⭐ Star scale-engine on GitHub](https://github.com/hongmaple0820/scale-engine)
