# 更新路线图 / Roadmap

> 最后更新 / Last updated: 2026-12-15 · 当前版本 / Current version: `0.59.0`
> 路线图表达**方向**而非承诺：条目可能随反馈调整优先级；已完成的能力一律回写到 [`CHANGELOG.md`](./CHANGELOG.md) 与官网 `#changelog`，不在这里长期保留「已完成」状态。
> This roadmap expresses **direction, not a commitment**: priorities may shift with feedback. Anything shipped is written back to [`CHANGELOG.md`](./CHANGELOG.md) and the website `#changelog` instead of lingering here as "done".
> 官网同步展示 / Website: <https://hongmaple0820.github.io/scale-engine/#roadmap>

## 状态标记 / Status legend

| 标记 / Marker | 含义 / Meaning |
|---|---|
| `[DONE]` | 已发布，见 [`CHANGELOG.md`](./CHANGELOG.md) / Shipped |
| `[WIP]` | 进行中，当前版本线 / In progress on the current line |
| `[PLAN]` | 计划中，尚未排期 / Planned, not yet scheduled |

---

## 正在进行 / Now（当前版本线）

- `[WIP]` **交互式安装 / 更新 / 卸载体验升级**：无参数入口与 `install` / `update` / `uninstall` 统一品牌横幅（版本、一句话价值、作者、作者官网、项目官网、协议）、编号步骤与默认项标记、执行前计划摘要、执行后结果总结；非 TTY / `--yes` / `--json` 保持可直接 `JSON.parse` 的纯 JSON。
- `[WIP]` **官网路线图与更新日志**：官网新增 `#roadmap` 与 `#changelog` 章节并进入顶部导航；版本、路线图与日志数据集中在 `docs/releases.js`，当前版本通过 `[data-version]` 与 `package.json` 绑定；中英双语与深浅主题一致。
- `[DONE]` **Unified Studio v6 与三引擎闭环**：单文件 Preact Studio、多宿主原生插件包、Shield / Orchestrator / Cortex 三引擎与可验证交付门禁已随 v0.59.0 发布，详见 [`CHANGELOG.md`](./CHANGELOG.md#0590---2026-12-15)。

## 下一步 / Next

- `[PLAN]` **安装第一公里可观测性**：`doctor` 覆盖 Node 版本、原生绑定 ABI、宿主配置备份与更新源连通性，给出可操作修复建议，让首次安装失败一眼可见原因。
- `[PLAN]` **验证深度自动化**：把 EARS+ 验收条款编译为可执行检查，持续检测 spec 与代码漂移，并把金数据集评测纳入 CI。
- `[PLAN]` **更新日志自动化**：发版脚本从提交记录生成 `CHANGELOG.md` 草稿，并在发布前校验 `package.json` 与官网 `docs/releases.js` 的版本三方一致。

## 远期 / Later

- `[PLAN]` **更多 Agent 宿主与渠道适配**：跟随主流 AI 编程宿主的插件规范变化，持续收敛 10+ 平台的共享内核与离线 ZIP 发布链路。
- `[PLAN]` **可视化路线图与里程碑同步**：官网支持按状态筛选路线图条目，并与 GitHub Milestones 建立只读同步。
- `[PLAN]` **治理 ROI 度量**：用运行时证据量化门禁、审查与进化引擎拦截的问题与节省的时间，让治理投入可被看见。

---

## English

### Now (current line)

- `[WIP]` **Interactive install / update / uninstall upgrade**: the no-arg entry and `install` / `update` / `uninstall` share one branded banner (version, one-line value, author, author site, project site, license), numbered steps with default markers, a plan summary before applying and a result recap afterwards; non-TTY / `--yes` / `--json` stay pure parseable JSON.
- `[WIP]` **Website roadmap & changelog**: new `#roadmap` and `#changelog` sections linked from the top navigation; versions, roadmap and log data live in `docs/releases.js`, the current version binds to `package.json` via `[data-version]`, with matching zh/en copy and light/dark themes.
- `[DONE]` **Unified Studio v6 & the three-engine loop**: single-file Preact Studio, multi-host native plugin bundles, the Shield / Orchestrator / Cortex engines and verifiable delivery gates shipped in v0.59.0 — see [`CHANGELOG.md`](./CHANGELOG.md).

### Next

- `[PLAN]` **First-mile install observability**: `doctor` covers Node version, native binding ABI, host config backups and update-source reachability with actionable fixes, so a failed first install explains itself.
- `[PLAN]` **Verification depth automation**: compile EARS+ acceptance clauses into executable checks, continuously detect spec/code drift and bring golden-dataset evals into CI.
- `[PLAN]` **Changelog automation**: the release script drafts `CHANGELOG.md` from commits and verifies version parity across `package.json` and the website `docs/releases.js` before publishing.

### Later

- `[PLAN]` **More agent hosts & channels**: track plugin-spec changes across major AI coding hosts while converging the shared kernel and offline ZIP release pipeline for 10+ platforms.
- `[PLAN]` **Filterable roadmap & milestone sync**: filter roadmap items by status on the site and mirror GitHub Milestones read-only.
- `[PLAN]` **Governance ROI metrics**: quantify the issues gates, reviews and evolution engines catch and the time they save from runtime evidence, so governance value becomes visible.
