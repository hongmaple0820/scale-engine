# GEMINI.md

SCALE Engine（`@hongmaple0820/scale-engine`）协作入口：工程规范见 [AGENTS.md](AGENTS.md)，11 节多智能体手册见 [TEAM_ORCHESTRATION_PLAYBOOK.md](docs/workflow/TEAM_ORCHESTRATION_PLAYBOOK.md)。

- 路由：单点用 Orchestrator（Neon 规划/Hydrogen 执行），并行用 `/swarm`，疑难用 `/boost`；Neon 用 `thinking_level`（禁用 `thinking_budget`）。
- 红线：禁 `git push`/`merge`/改 lockfile/触 `.env*`/`secrets/`/`dist/`；禁 `skip`/`any`/`eslint-disable`；无真实命令输出不宣称通过。
