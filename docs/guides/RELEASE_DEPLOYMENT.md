# 本地一键发版与部署指南

本文档定义 `@hongmaple0820/scale-engine` 与伴生插件 `@hongmaple0820/dsh-scale` 的**本地一键打包、质检、发版、打 Tag、推送与 Release 创建**标准流程。完整脚本设计为**幂等可重入**：如中途网络中断或 2FA 取消，直接重新执行同一命令即可从断点继续。

---

## 一、一键执行命令（任意目录可执行）

### 1. Windows PowerShell（推荐）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File E:\project\scale-engine\scripts\release\local-release.ps1
```

### 2. 跨平台 Node 命令

```bash
node E:\project\scale-engine\scripts\release\local-release.mjs
```

### 3. 仓库内快捷方式

```bash
npm run release:local
```

### 4. 安全预演（Dry-Run，不登录、不改分支、不发版、不推送）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File E:\project\scale-engine\scripts\release\local-release.ps1 --dry-run
```

> 提示：若刚在同一 Commit 上跑完过全量 `npm test` 与 `npm run test:e2e`，可追加 `--skip-tests --skip-e2e` 加速；若需在发版脚本内重跑全量测试文件，请追加 `--full-tests`。

---

## 二、您只需配合的授权环节

脚本会自动完成其余全部构建、校验与推送工作，运行过程中仅以下两类操作需要人工授权：

1. **npm 登录与 2FA 授权**
   - 当检测到本机未登录或登录已过期时，脚本会自动拉起 `npm login --registry=https://registry.npmjs.org`，请在浏览器/终端完成登录。
   - 执行 `npm publish --access public` 时（含主包与 `packages/dsh-scale`），若账号开启了 WebAuthn / 2FA，请在弹出的浏览器页面点击确认（或执行时传入 `--otp <code>`）。
2. **Git / GitHub / Gitee 凭据授权（仅凭据失效时弹出）**
   - 脚本依赖本机已登录的 Git Credential Manager 与 `gh` CLI（可用 `gh auth status` 预检）；若未登录会自动拉起 `gh auth login`。
   - 如需在推送 Gitee tag 后同时补齐 Gitee Release 页面描述，请在当前终端进程设置临时变量：`$env:GITEE_TOKEN='<gitee-token>'`，否则脚本会只推送 git 分支/tag，并提示后续补跑命令。

---

## 三、全自动 6 阶段流水线

| 阶段 | 执行内容 | 幂等/门禁说明 |
| --- | --- | --- |
| **Phase 0 预检** | 检查是否存在未完成合并/变基（`MERGE_HEAD` / `REBASE_HEAD`）、校验工作区干净、读取主包与 `dsh-scale` 版本、校验 `CHANGELOG.md` 对应版本章节 | 任一缺失或冲突立即阻断（`--dry-run --allow-dirty` 仅放行普通脏文件） |
| **Phase 1 授权** | 检测 `npm whoami` 与 `gh auth status`，未登录时交互式拉起登录 | `--dry-run` 仅检查不拉起登录 |
| **Phase 2 分支合入** | 将当前开发分支同步合入生产分支 `master`（可用 `--no-merge-master` 留在当前分支） | 记录最终发布的 40 位 `releaseSha` |
| **Phase 3 打包与门禁** | 依次执行 `learning:health`、`docs:health`、`typecheck`、`lint --quiet`、`build`（含 `build-mcp-app` 与 `build-plugin-bundles`）、`verify-release-manifest --expected-sha <sha> --require-sha`、`eval:golden`、`test:quick`（或 `--full-tests`）、`test:e2e`（Studio 无 Mock E2E）、`smoke:package`、`smoke:tarball`、`npm pack --dry-run`、`packages/dsh-scale` build/pack、`npm audit --omit=dev` | 确保 `dist/release-manifest.json` 与 `master` 最终 Commit SHA 完全一致 |
| **Phase 4 双包发版** | 先查 `npm view`：未发布则执行 `npm publish --access public`（主包 + `@hongmaple0820/dsh-scale`），已存在自动跳过 | **注意**：本地发布不传 `--provenance`（仅 CI OIDC 支持） |
| **Phase 5 打标与推送** | 创建/复核 Annotated Tag `vX.Y.Z`，推送分支与 tag 到 `origin`，创建 GitHub Release；如存在 `gitee` remote 则推送 `gitee` 并按需同步 Release | 若 `vX.Y.Z` tag 指向别的 commit 会安全报错 |
| **Phase 6 线上回测** | 执行 `post-publish-smoke.mjs --mode registry`，直接从 `https://registry.npmjs.org` 安装验证 `scale version --json` 与 `before-stop` 钩子 | 验证用户 `npx` 实装链路可用 |

---

## 四、常用参数速查

| 参数 | 作用 |
| --- | --- |
| `--dry-run` | 只演练计划与构建/门禁（或搭配 `--plan-only` 秒级预览计划） |
| `--full-tests` | 用全量 `npm test` 替代默认的快速门禁 `npm run test:quick` |
| `--skip-tests` / `--skip-e2e` | 跳过 Vitest 或 Playwright E2E（同 Commit 已人工验过时使用） |
| `--skip-audit` | 本机访问 `registry.npmjs.org` audit 接口异常时跳过生产审计 |
| `--skip-github-release` | 跳过通过 `gh` 创建 GitHub Release |
| `--skip-gitee` | 跳过推送 Gitee 远端与 Gitee Release 同步 |
| `--skip-post-smoke` | 跳过发布后从 npm Registry 实装回测 |
| `--no-merge-master` | 不自动切换到 `master` 合入，直接在当前分支构建并打标 |
| `--target-branch <branch>` | 指定合入目标分支（默认 `master`） |
| `--registry <url>` | 指定 npm registry（默认 `https://registry.npmjs.org`） |
| `--otp <code>` | 显式传递 npm 2FA 一次性验证码 |

---

## 五、与 GitHub Actions 自动发版的协作关系

- 本地脚本推送 `vX.Y.Z` tag 到 GitHub 后，会同时触发 [`.github/workflows/publish.yml`](../../.github/workflows/publish.yml)。
- 工作流内已具备幂等检查：`npm view "<pkg>@$LOCAL" version` 与 `gh release view "v${VERSION}"` 均会识别本地已发完的包与 Release 并自动跳过，随后自动执行 `verify-published` 进行公网 CI 复检。
- 若希望完全交给 GitHub Actions 发包，仍可先走 PR 合入 `master` 再推送 `vX.Y.Z` tag（由 `NPM_TOKEN` + `--provenance` 发布）。
- 附属包策略参见 [../RELEASE_READINESS.md](../RELEASE_READINESS.md) 与 [../GITLAB_FLOW.md](../GITLAB_FLOW.md)：`vscode-extension`（`0.45.0`）独立暂停维护，不纳入主包发布流水线；完整版本记录见 [../../CHANGELOG.md](../../CHANGELOG.md)。

---

## 六、常见故障与断点续跑

1. **发版途中 2FA 超时或取消**：直接重跑同一命令。Phase 4 会自动跳过已成功的包，仅继续尚未完成的发布与推送。
2. **本地 `master` 分支无法 fast-forward `origin/master`**：先执行 `git checkout master` 检查本地历史分歧，对齐后再重跑脚本。
3. **Gitee 推送超时或未配置 `GITEE_TOKEN`**：脚本不会因 Gitee 报错而回滚或阻断已完成的 npm/GitHub 发布，可稍后单独执行 `git push gitee master && git push gitee vX.Y.Z` 与 `npm run release:sync-gitee`。
