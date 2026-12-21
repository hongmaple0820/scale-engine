# 全平台安装、更新、卸载与部署发版工程规范

> 适用范围：CLI / 包管理器、PC 桌面端、移动端与小程序、Web 双托管与容器服务、跨操作系统及多语言（i18n）交付。
> 核心原则：**全局优先、键盘直觉、品牌清晰、变更透明、数据可保、CI-First 可回滚、机检防漂移**。

---

## 一、CLI 与包管理器（npm / pnpm / bun / PyPI / uv / Homebrew / Winget / Scoop / Cargo / Go）

### 1.1 安装作用域（纯全局默认）
- `install` 默认执行**用户级/全局安装**（配置本机运行时、全局规范、Hooks/MCP 与已探测宿主插件），在任意目录均可直接运行。
- 项目级接入（向当前仓库写入 `.scale/`、`AGENTS.md` 等配置）必须显式传 `--project` / `--dir <path>` 或通过独立 `init` 命令触发，严禁在用户主目录误灌项目配置。
- `npx` 临时运行与全局安装共用同一套交互体验、品牌卡片与版本信息；完成后明确提示全局固定命令安装方式（如 `npm install -g <pkg>@latest`）。

### 1.2 品牌与产品介绍首屏卡片（TTY 必显）
交互式进入无参数入口、`install`、`update`、`uninstall` 时，必须先呈现结构化卡片：
- 几何徽标 + **产品名称与当前版本号** + 一句话核心价值。
- **3 条核心能力要点**（让新用户在 5 秒内看懂装完能干什么）。
- **作者与双站信息**：作者「鸿枫 / hongmaple」、作者官网、项目主站（Cloudflare Pages）与镜像站（GitHub Pages）、GitHub 仓库、许可证摘要。
- **作用域说明**：明确告知本次操作是「全局用户级」还是「当前项目级」。

### 1.3 原生键盘 TUI 与降级契约
- **首选零外部依赖 Raw-Mode TUI**（或极轻量提示库，避免单文件 bundle 膨胀）：
  - 单选：`↑/↓` 或 `j/k` 移动光标、`1–9` 直达、`Enter` 确认、`Esc` 返回或取消（`◉ / ◯`）。
  - 多选：`↑/↓` 移动、`Space` 勾选/取消（`◼ / ◻`）、`a` 全选/反选、`Enter` 提交。
  - 确认：`←/→`、`Tab` 切换，`y/n` 直选，`Enter` 确认；破坏性操作默认焦点落在「否」。
  - 异步步骤：Braille Spinner + 耗时（`ms` / `s`），完成后收起为单行状态摘要（`◆ 标题 · 已选项`）。
- **干净退出**：`try/finally` 必恢复 `setRawMode(false)` 与显示光标 `\x1b[?25h`；`Ctrl+C` 输出明确取消提示并以退出码 `130` 退出、不挂起进程。
- **可访问性与自动降级**：管道输入、非 TTY 或 `TERM=dumb` 自动降级为编号/ID 行输入；`NO_COLOR` 下零 ANSI 转义符，状态仅靠纯文本符号（`✓` / `!` / `x` / `-`）区分。

### 1.4 非交互与自动化契约
- 检测到非 TTY、`--yes` 或 `--json` 时，**严禁输出横幅、Spinner、动画或提问**，stdout 必须可直接 `JSON.parse`。
- 报错信息必须结构化包含原因、触发命令与可执行修复建议（禁止吞异常或仅吐栈跟踪）。

### 1.5 更新与卸载契约
- **更新**：TTY 展示 `vCurrent → vLatest`、安装形态、来源渠道（`stable` / `beta`）与将同步的组件清单，确认后再执行；本地源码链接（`npm-link-dev`）必须受保护拒绝覆盖；完成后给出同步明细与失败回滚命令。
- **卸载**：支持「全局卸载 / 当前项目卸载」双作用域选择；先输出完整移除清单、磁盘体积与**默认保留的个人数据路径**；清除个人记忆/凭据/自定义规范必须经过**二次确认**（交互输入 `DELETE`；非 TTY 必须显式 `--purge-data --yes`，缺 `--yes` 不得删数据或退出码非 0）；提供 `--dry-run` 只读预览。

---

## 二、PC 桌面安装包（Windows / macOS / Linux）

| 平台 | 推荐打包格式 | 签名与公证要求 | 默认安装与数据目录 |
| :--- | :--- | :--- | :--- |
| Windows | NSIS / MSI / MSIX | Authenticode 代码签名 + RFC 3161 时间戳 | Per-User 免提权安装（`%LOCALAPPDATA%`），数据存 `%APPDATA%` |
| macOS | Universal2 `.dmg` / `.pkg` | Developer ID 签名 + `notarytool` 公证 + `stapler` 装订 | 拖拽/用户级 `/Applications`，数据存 `~/Library/Application Support` |
| Linux | AppImage / `.deb` / `.rpm` / Flatpak | GPG 签名 + `SHA256SUMS.txt` | `~/.local/bin` 或包管理器标准路径，数据存 `~/.config` / XDG 目录 |

- **首次启动向导**：品牌欢迎页、语言自动探测与切换、安装位置与数据目录说明、可选宿主集成开关。
- **更新引擎**（`electron-updater` / Tauri Updater / Sparkle / WinSparkle）：
  - 支持 `stable / beta / canary` 渠道与灰度比例，强制校验安装包签名与 SHA-256。
  - 支持差分下载、后台静默准备、下次启动原子替换；启动健康检查失败必须自动回滚上一版本。
- **干净卸载**：先停止守护进程与托盘，移除快捷方式、注册表自启项、LaunchAgent 或 systemd user unit；**默认保留用户数据目录**，仅当用户显式勾选「同时删除个人数据」并二次确认时才清理。

---

## 三、移动端安装包与小程序（Android / iOS / HarmonyOS / Mini-App）

- **产物与体积治理**：Android 优先 AAB（按 ABI/密度分包），iOS 使用 TestFlight + App Store Connect，HarmonyOS 输出 `.hap` / `.app`；配置单包体积预算超限门禁。
- **签名与凭据安全**：Keystore、Provisioning Profile、HarmonyOS `.p12`/`.p7b` 与商店 API Key 一律托管于加密 Vault / CI Secrets / KMS，严禁入仓或打印到日志。
- **版本升级与灰度**：
  - 提供远程版本策略接口，明确区分「弱更新（可跳过）」「强更新（阻断旧版）」与「最低兼容版本」，按比例/白名单分批灰度。
  - 本地数据库迁移必须向前兼容并具备失败保护/备份机制，严禁升级即清空用户数据。
- **重装连续性与隐私**：支持云端/E2EE 加密配置恢复；卸载时正确清理系统 Keychain/Keystore 敏感令牌；上线前完成隐私清单与权限声明核验。

---

## 四、Web 双托管与容器服务（Cloudflare Pages / GitHub Pages / Docker / K8s）

- **CI-First 倒序发版**：
  1. 本地轻量预检、白名单与体积校验（早失败）；
  2. 推送主分支与 Tag 触发 CI；
  3. 等待 CI 全绿；
  4. 核验 GitHub Release `SHA256SUMS.txt` 完整覆盖所有必需资产；
  5. 全部通过后再执行 Registry 发布与线上实装回测。
- **双托管主备入口**：主站（自定义域名 Cloudflare Pages）与镜像站（GitHub Pages）必须同时维护在单一数据源中；部署脚本锁定工具版本、自动读取真实 `result.subdomain` 绑定代理 CNAME、遇到传播期瞬时 `Error 1014` 自动重试核验 `HTTP 200`。
- **容器与服务端**：构建 `linux/amd64` + `linux/arm64` 多架构镜像，附带 SBOM 与 Cosign 签名，通过 `/healthz` + `/readyz` 探针验证滚动升级与自动回滚；构建产物写入绑定 40 位 Git SHA 的 `release-manifest.json`。

---

## 五、跨操作系统与多语言（i18n）规范

- **跨 OS 兼容**：兼容 Windows PowerShell 5.1（禁 `&&` / POSIX 假设）、cmd、WSL、macOS 与 Linux；所有文件统一 UTF-8 无 BOM，路径操作统一归一化并校验沙箱边界防 `../` 穿越。
- **多语言单一事实源**：默认自动读取系统 locale，交互向导支持随时切换 `zh-CN` / `en-US`；CI 门禁递归校验中英 i18n 键树完全相等，无孤儿键、无缺键；面向用户的文案禁止暴露内部字段名、未翻译状态码或多余解释小字。
- **网络与发版容错**：发布时显式指定官方源 `--registry=https://registry.npmjs.org`（隔离国内读取镜像配置）；自动继承系统代理；支持 `--otp` 一次性动态码绕开浏览器 Web 2FA 轮询超时；发布失败必须保留 npm debug 日志目录并打印可执行排障提示。

---

## 六、企业级发版门禁清单与负向自测

- **三方版本一致**：`package.json#version`、官网版本清单、`CHANGELOG.md` 最新版本段（`## <version> - YYYY-MM-DD`）完全一致。
- **Workflow 契约机检**：CI 工作流调用的每个 `npm run <script>` 必须在 `package.json#scripts` 真实存在；文档中所有命令必须在 CLI 注册表真实存在。
- **零泄漏与零伪造**：所有公开文档、插件包与安装产物机检零本机路径泄漏、零明文凭据；所有 `LICENSE` 与主仓逐字节一致；禁止伪造基准、访问量或贡献者。
- **负向自测铁律**：每项门禁（版本漂移、命令失效、i18n 缺键、路径泄漏、Asset 缺失、E404 诊断）均须配备故意破坏输入即可拦截报错的自动化测试。
- **绝对路径交付**：向用户输出任何一键安装/发版/部署/自检命令时，必须展开真实完整的绝对路径，方便任意终端目录直接复制执行；仓库内可公开文件一律保留 `<project-root>` 占位符。
