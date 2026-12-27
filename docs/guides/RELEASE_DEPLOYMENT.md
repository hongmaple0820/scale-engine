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
2. **Git / GitHub 凭据授权（仅凭据失效时弹出）**
   - 脚本依赖本机已登录的 Git Credential Manager 与 `gh` CLI（可用 `gh auth status` 预检）；若未登录会自动拉起 `gh auth login`。
   - Gitee 同步改为**纯本地 Git 同步**：`local-release.mjs` Phase 5 仅从本地推送当前发布分支与本次 Tag `vX.Y.Z` 到 `gitee`（不再同步 Gitee Release，也无需配置 `GITEE_TOKEN`；单点失败不阻断已完成的 npm/GitHub 发布，可用 `--skip-gitee` 跳过）。

---

## 三、全自动 6 阶段流水线

| 阶段 | 执行内容 | 幂等/门禁说明 |
| --- | --- | --- |
| **Phase 0 预检** | 检查是否存在未完成合并/变基（`MERGE_HEAD` / `REBASE_HEAD`）、校验工作区干净、读取主包与 `dsh-scale` 版本、校验 `CHANGELOG.md` 对应版本章节 | 任一缺失或冲突立即阻断（`--dry-run --allow-dirty` 仅放行普通脏文件） |
| **Phase 1 授权** | 检测 `npm whoami` 与 `gh auth status`，未登录时交互式拉起登录 | `--dry-run` 仅检查不拉起登录 |
| **Phase 2 分支合入** | 将当前开发分支同步合入生产分支 `master`（可用 `--no-merge-master` 留在当前分支） | 记录最终发布的 40 位 `releaseSha` |
| **Phase 3 打包与门禁** | 依次执行 `learning:health`、`docs:health`、`typecheck`、`lint --quiet`、`build`（含 `build-mcp-app` 与 `build-plugin-bundles`）、`verify-release-manifest --expected-sha <sha> --require-sha`、`eval:golden`、`test:quick`（或 `--full-tests`）、`test:e2e`（Studio 无 Mock E2E）、`smoke:package`、`smoke:tarball`、`npm pack --dry-run`、`packages/dsh-scale` build/pack、`npm audit --omit=dev` | 确保 `dist/release-manifest.json` 与 `master` 最终 Commit SHA 完全一致 |
| **Phase 4 双包发版** | 先查 `npm view`：未发布则执行 `npm publish --access public`（主包 + `@hongmaple0820/dsh-scale`），已存在自动跳过 | **注意**：本地发布不传 `--provenance`（仅 CI OIDC 支持） |
| **Phase 5 打标与推送** | 创建/复核 Annotated Tag `vX.Y.Z`，推送分支与 tag 到 `origin` 并创建 GitHub Release；若存在 `gitee` 远端则从本地推送分支与 `vX.Y.Z` Tag（不同步 Gitee Release） | 若 `vX.Y.Z` tag 指向别的 commit 会安全报错；Gitee 本地推送失败不阻断已完成的 npm/GitHub 发布 |
| **Phase 6 线上回测** | 执行 `post-publish-smoke.mjs --mode registry`，以按次隔离探测缓存与渐进退避（默认 3s→15s、最多 45 次 / 10 分钟，含源站精确版本 HTTP 诊断与安装阶段瞬态 CDN 重试）等待版本传播并验证 `scale version --json` 与 `before-stop` 钩子 | 验证用户 `npx` 实装链路可用；支持 `--retries`、`--retry-delay-ms`、`--max-wait-ms`、`--install-retries` 覆写 |

---

## 四、常用参数速查

| 参数 | 作用 |
| --- | --- |
| `--dry-run` | 只演练计划与构建/门禁（或搭配 `--plan-only` 秒级预览计划；追加 `--json` 静默 Phase 文本日志并向 stdout 输出可直接 `JSON.parse` 的纯 JSON） |
| `--full-tests` | 用全量 `npm test` 替代默认的快速门禁 `npm run test:quick` |
| `--skip-tests` / `--skip-e2e` | 跳过 Vitest 或 Playwright E2E（同 Commit 已人工验过时使用） |
| `--skip-audit` | 本机访问 `registry.npmjs.org` audit 接口异常时跳过生产审计 |
| `--skip-github-release` | 跳过通过 `gh` 创建 GitHub Release |
| `--skip-gitee` | 跳过本地发版 Phase 5 的 Gitee 本地分支/Tag 推送同步 |
| `--skip-post-smoke` | 跳过发布后从 npm Registry 实装回测 |
| `--no-merge-master` | 不自动切换到 `master` 合入，直接在当前分支构建并打标 |
| `--target-branch <branch>` | 指定合入目标分支（默认 `master`） |
| `--registry <url>` | 指定 npm registry（默认 `https://registry.npmjs.org`） |
| `--otp <code>` | 显式传递 npm 2FA 一次性验证码 |

---

## 五、发版渠道说明（已停用 GitHub Actions npm 发版）

- 原 `.github/workflows/publish.yml` 与 GitHub Deployments 的 `npm` 环境已移除，日常发布统一通过本机 `local-release.ps1` / `local-release.mjs`（含本地 2FA/WebAuthn 授权与 `post-publish-smoke --mode registry` 实装回测）执行，不再由 GitHub Actions `npm` Deployment 触发发包。
- GitHub Actions 仅保留源码质量门禁（`ci-source.yml`）、已发包预检（`scale-gate.yml`）与官网双托管部署（`docs.yml` -> `github-pages` 与 `deploy-cloudflare-pages.yml` -> Cloudflare Pages）。
- **官网双托管与自定义域名（`scale-engine.hongmaple.top`）**：
  - **统一入口（单一数据源 `docs/site-links.js`，两个入口必须同时展示，任一托管故障时另一个仍可达）**：

    | 入口 | 地址 | 用途 |
    | --- | --- | --- |
    | 主站 · Cloudflare Pages | <https://scale-engine.hongmaple.top/> | 自定义域名主站，首选访问入口 |
    | 镜像 · GitHub Pages | <https://hongmaple0820.github.io/scale-engine/> | GitHub 托管镜像，主站故障或 DNS 未生效时兜底 |

    官网页脚静态 HTML 保留两处可读 URL 兜底，`docs/site.js` 按 `docs/site-links.js` 覆盖 `href` 与 URL 文本；四份 README、发版手册与页脚引用同一组地址，禁止写成两个互相矛盾的域名。
  - **Secrets 初始化（本机绝对路径，可直接复制）**：
    ```bash
    node E:\project\scale-engine\scripts\setup-secrets.mjs --domain scale-engine.hongmaple.top
    ```
    优先无回显读取当前终端 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`，缺失时走隐藏输入，可用 `--prompt` 强制交互覆盖环境变量；写入两项 Secrets 与仓库变量 `CLOUDFLARE_PAGES_DOMAIN` 后自动触发 Cloudflare 部署工作流。
  - **双端一键直传（本机绝对路径，可直接复制）**：
    ```bash
    node E:\project\scale-engine\scripts\deploy-site.mjs --target both --domain scale-engine.hongmaple.top
    ```
    PowerShell 入口：
    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File E:\project\scale-engine\scripts\deploy-site.ps1 --target both --domain scale-engine.hongmaple.top
    ```
    锁定 `wrangler@4.160.0` 防镜像兼容异常，自动读取 Pages 项目真实 `result.subdomain` 如 `scale-engine-ews.pages.dev`、以幂等 `GET/POST` 绑定自定义域名并写入 `hongmaple.top` 代理 CNAME，随后触发 GitHub Pages 并重试核验 HTTPS 200；GitHub Pages 镜像如需单独域名使用 `--pages-domain`。预演用 `node E:\project\scale-engine\scripts\deploy-site.mjs --target both --dry-run --json`（零外部命令、零网络）。
- 附属包策略参见 [../RELEASE_READINESS.md](../RELEASE_READINESS.md) 与 [../GITLAB_FLOW.md](../GITLAB_FLOW.md)：`vscode-extension`（`0.45.0`）独立暂停维护，不纳入主包发布流水线；完整版本记录见 [../../CHANGELOG.md](../../CHANGELOG.md)。

---

## 六、常见故障与断点续跑

1. **发版途中 2FA 超时或取消**：直接重跑同一命令。Phase 4 会自动跳过已成功的包，仅继续尚未完成的发布与推送。
2. **本地 `master` 分支无法 fast-forward `origin/master`**：先执行 `git checkout master` 检查本地历史分歧，对齐后再重跑脚本。
3. **Gitee 仅做本地 Git 同步（不同步 Gitee Release）**：`local-release.mjs` Phase 5 会从本地推送发布分支与本次 `vX.Y.Z` Tag 到 `gitee` 镜像，旧版 `scripts/release/sync-gitee-releases.mjs` 与 `release:sync-gitee` 脚本均已移除，不再创建或同步 Gitee Release，也无需配置 `GITEE_TOKEN`；若跳过或推送失败，事后在本地直接执行 `git push gitee master && git push gitee vX.Y.Z` 补推即可。
4. **自定义域名返回 `HTTP 403` / `error code: 1014`（CNAME Cross-User Banned）**：说明 DNS CNAME 误指向了其他账号占用的 `scale-engine.pages.dev`。须将 `hongmaple.top` 下的 `scale-engine` CNAME 指向本账号 Pages 项目真实 `result.subdomain`（`scale-engine-ews.pages.dev`，开启 Proxied），且在 Pages 项目中确认已绑定 `scale-engine.hongmaple.top`；部署核验阶段若遇到瞬时 `1014` 会自动重试直至传播完成。
5. **`404 Not Found - GET https://registry.npmjs.org/-/v1/done?authId=***`（Web 2FA 超时或取消）**：说明 npm 浏览器 Web 2FA 轮询会话已过期或被取消（非代码问题）。直接追加 `--otp <6位动态码>` 重跑以绕开浏览器轮询，或先执行 `npm login --registry=https://registry.npmjs.org` 并在重跑后立即在浏览器完成确认；失败时脚本会保留 npm debug 日志目录便于排查。
6. **`404 Not Found - PUT https://registry.npmjs.org/<scope>/<pkg>`（Token 权限或登录态失效）**：对已存在的自有包返回 `PUT 404` 通常说明生效 Token 缺少目标包 `Read and write` 权限（如 Granular Access Token 范围漏选）、全局默认镜像非官方源导致官方源凭据未刷新，或终端残留旧 `NPM_TOKEN`。先清理终端 `NPM_TOKEN`，再显式带官方源执行 `npm logout --registry=https://registry.npmjs.org && npm login --registry=https://registry.npmjs.org` 后重跑。
7. **Phase 6 `post-publish-smoke --mode registry` 遇到 CDN 边缘节点传播延迟**：`post-publish-smoke.mjs` 默认采用按次隔离探测缓存（防旧 `404` packument/ETag 粘滞）、`3s→5s→8s→10s→12s→15s` 渐进退避（默认上限 45 次 / `--max-wait-ms 600000`），并辅以精确版本端点的无缓存 HTTP 诊断及 `npm install` 瞬态 `ETARGET`/`E404` 自动重试（`--install-retries 3`）。若日志出现 `origin=200 version-live, waiting for CDN packument propagation`，说明发包已成功且源站可读，仅需等待边缘 CDN 刷新或稍后单独补跑 `npm run smoke:post-publish -- --version <ver>` 即可，无需重复 `npm publish`。
