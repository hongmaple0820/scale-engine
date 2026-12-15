# AGENTS.md

`scale-engine` 仓库工程入口（详细指引见 `README.md`、`docs/guides/GETTING_STARTED.md`、`docs/workflow/README.md`、`.scale/workspace.json`）。

## 核心工作原则

- **先查现状再改**：不动未确认范围；保留用户未提交改动；不把 worktree/缓存/日志/截图混入提交。
- **纠错倒金字塔**：能固化到 `tsc`/ESLint/Shield/测试的硬门禁，绝不只写口头规则。
- **实证优先**：未运行验证不宣称通过；`dry-run` 不代表质量通过；shell 命令优先加 `rtk` 前缀。
- **pstack 交互原语**：`scale prompt align`（对齐+单问决策树）、`reframe`（术语升维）、`sharpen`（纵深打磨）、`bro`（30s 拍板摘要）、`arena`（多原型对比）、`scale rules audit`（规则预算审计）。

## 常用入口与三引擎

```bash
make preflight && make gate-workflow && make gate-quality
scale verify --profile default          # 或 scripts/workflow/verify.ps1 -Profile default
scale shield compile|status|test        # 钩子拦截引擎
scale orch start|stop|status            # 声明式编排守护进程
scale cortex evolve|extract|inject|metrics # 持续进化引擎
```

按需加载技能索引：`.scale/skills/_INDEX.md`（含 `api-design`、`code-review`、`debugging`、`documentation`、`performance`、`planning`、`refactoring`、`release`、`security-audit`、`tdd`、`wewrite`、`huashu-motion`）。

## 交付与等级

- **S / M / L / CRITICAL**：按影响面补 `explore/plan/verification/summary`；最终汇报须列明：改了什么、运行了哪些验证及结果、哪些未验证及原因。
