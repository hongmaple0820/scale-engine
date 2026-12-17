# SCALE Engine

> An executable AI governance engine with workflow gates, evidence and skill orchestration.

**Author：** 鸿枫 / hongmaple · [https://scale-os.hongmaple.top/](https://scale-os.hongmaple.top/) · 2496155694@qq.com

[English](LISTING.en.md) · [Docs](https://github.com/hongmaple0820/scale-engine#readme) · [Tutorials](https://github.com/hongmaple0820/scale-engine/blob/master/docs/guides/GETTING_STARTED.md) · [GitHub](https://github.com/hongmaple0820/scale-engine)

[![License](https://img.shields.io/badge/License-SEE_LICENSE_IN_LICENSE-10b981.svg)](https://github.com/hongmaple0820/scale-engine/blob/master/LICENSE)
[![i18n](https://img.shields.io/badge/i18n-zh_%7C_en-0ea5e9.svg)](https://github.com/hongmaple0820/scale-engine#readme)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D_22-339933.svg)](https://nodejs.org/)
[![Star](https://img.shields.io/badge/GitHub_Star-scale--engine-f59e0b.svg)](https://github.com/hongmaple0820/scale-engine)

## What it is

SCALE Engine is an executable AI agent governance engine: FSM-based workflow orchestration, hard gates that codify quality rules (tsc / ESLint / Shield / tests), a continuous-evolution engine for rules, and traceable HTML evidence artifacts. It turns principles like 'inspect before you change' and 'no passing claim without verification' from words into machine-enforced gates, giving multi-agent work a clear discipline. Forked from upstream yeachan-heo/scale-engine; this repository is maintained by 鸿枫 / hongmaple.

## Why use it

- FSM workflow orchestration: 10+ flows including BASIC, TDD, BUG_FIX and SECURITY_AUDIT
- Hard gates: codify rules into tsc / ESLint / Shield / tests, not word-of-mouth
- Eight specialist agents, ten reusable skills and nine risk detectors
- Continuous evolution: cortex evolve / extract / inject to distill team rules
- Traceable evidence: HTML artifacts that leave verification results on record

## Plugins

### SCALE Engine `scale-engine`

> Workflows, hard gates and evidence chains for AI agents.

SCALE Engine provides executable workflow governance: an FSM drives development flows, Shield hooks intercept risk around tool calls, verify / release gates check quality by profile, cortex continuously extracts and injects rules, and the whole run produces traceable artifacts. Works with Claude Code, Codex, Cursor, Gemini and other hosts.

- **Features**：FSM workflows and 10+ preset flows · Shield hooks with verify / release gates · 8 agents / 10 skills / 9 detectors and cortex evolution
- **Scale**：8 agents · 10 skills · 9 detectors
- **Category**：Developer Tools
- **npm**：`@hongmaple0820/scale-engine` · [README](../README.md)

## Quick start

1. Requirements：Node.js >= 22.12.0 / npm 或兼容包管理器 / npm or compatible package manager
2. Install：`npm i @hongmaple0820/scale-engine` (or install individual plugins)
3. Follow the [tutorials](https://github.com/hongmaple0820/scale-engine/blob/master/docs/guides/GETTING_STARTED.md) to wire up your agent host.

## Community

- **License**：[SEE LICENSE IN LICENSE](https://github.com/hongmaple0820/scale-engine/blob/master/LICENSE)
- **Docs**：[https://github.com/hongmaple0820/scale-engine#readme](https://github.com/hongmaple0820/scale-engine#readme)
- **Issues**：[https://github.com/hongmaple0820/scale-engine/issues](https://github.com/hongmaple0820/scale-engine/issues)
- **WeChat Official**：鸿枫技术栈 · **WeChat**：mapleCx330 · **QQ**：2496155694（Group 628043364，tech talks only）
- **Bilibili**：https://space.bilibili.com/435181713 · **X**：https://x.com/hongmaple0820

> ⭐ **If SCALE helped you put rules into practice, a Star ⭐ on the repo is the biggest motivation to keep maintaining it.**

> [⭐ Star scale-engine on GitHub](https://github.com/hongmaple0820/scale-engine)
