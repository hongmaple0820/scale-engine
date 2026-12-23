# SCALE Engine 仓库上手

这份文档面向要开发 `scale-engine` 仓库本身的人，不是面向安装 CLI 的最终用户。

## 15 分钟路径

1. 先读根目录 [README.md](../../README.md)。
2. 跑本仓库 workflow 预检：

```bash
make preflight
```

3. 看当前可用验证面：

```bash
make verify-list
```

4. 建一个任务骨架并记录探索：

```bash
make new-task NAME=example LEVEL=M
make plan NAME=example LEVEL=M
make explore FILES='AGENTS.md CLAUDE.md README.md package.json' MSG='main contradiction'
make gate-workflow
```

5. 做完改动后跑质量面：

```bash
make gate-quality
make verify PROFILE=default
git diff --check
```

如果改动影响安装、第三方能力、skills、记忆或知识库入口，还要跑安装烟测：

```bash
make setup-smoke
npm run smoke:setup
npm run smoke:providers
```

`smoke:setup` 负责安装入口和配置路径；`smoke:providers` 负责真实 gbrain/graphify 回放。没有远端 gbrain 或大项目 Graphify 环境时，默认报告 `blocked` 并给出修复命令；如果要把它作为强制门禁，使用 `npm run smoke:gbrain` 或 `npm run smoke:graphify -- --large-project <path>`。

准备发版本仓库时，直接跑完整发布门禁：

```bash
npm run release:check
```

如果全量测试卡住或需要定位顺序相关问题，再用 `npm run test:serial` 做排障；不要把它当成默认发布门禁。

如果失败和本机 shell、PATH、Python、Bun、Cargo 或第三方 CLI 有关，先跑：

```bash
scale doctor env --json
```

`scale doctor env` 里有一项 `guardrail-ast`：护栏先跑 regex 预筛，再用 AST 精确确认（排除字符串字面量和注释里的假命中）。AST 需要 `typescript`，它在本包里是**可选 peer**——pnpm 非 hoisted 布局或 `autoInstallPeers: false` 时可能没被装上。这种情况下该项显示 `[WARN] regex-only mode`，检测覆盖面不变（AST 只会收窄 regex 结果，从不新增），但假阳性会变多。想去掉这个告警，在宿主工程里装一下即可：

```bash
npm install typescript   # 或 pnpm add typescript
```

## SCALE 2.0 引擎开发

三引擎开发时的常用命令：

```bash
# Shield: 编译策略 → hook 脚本
scale shield compile
scale shield test

# Orchestrator: 启动编排 daemon (开发调试)
scale orch start
scale orch status
scale orch stop

# Cortex: 从失败日志提取学习
scale cortex extract
scale cortex inject --minimal
```

## 你应该看到什么

- `.scale/workspace.json` 明确了 `dev -> master` 的仓库分支策略。
- `.agent/project.json` 定义了本仓库的 Node/TypeScript 验证命令。
- `scripts/gates/*` 和 `scripts/workflow/*` 不是说明文档，而是可执行入口。
- `.planning/tasks/<date>-<task>/` 用于任务级证据，不再把临时过程写进 `docs/`。
- `.scale/skills/_INDEX.md` 是仓库内 canonical 技能索引；改前端（含 `docs/` 静态官网）前先读 `.scale/skills/frontend-design/SKILL.md`，改动过的 UI 要按其中的证据清单留截图与浏览器实测记录。踩过的实现坑主动回写 `.scale/skills/ANTI-PATTERNS/common-pitfalls.md`，让经验沉淀成门禁可复用的规则，而不是只留在某次会话里。

## 官网与品牌资产

- 官网顶部 logo 与 favicon 必须使用 `assets/brand/scale-engine-icon.svg` 的官方品牌图标（盾牌 + S 执行路径 + 轨道验证点），不要用占位横线或自行改色、拉伸。
- 静态官网只发布 `docs/`，所以 `docs/assets/scale-engine-icon.svg` 是品牌源文件的同步副本；更新品牌图标后两份文件保持一致，`docs:health` 的 `site-release-sync` 会比对两者并在缺失、过时或页面未引用时失败。
- 完整字标 `assets/brand/scale-engine-logo.svg` 用于 README / 文档封面；96px 以下只用图标，不带字标。

## 站内文档与全局搜索

- `docs/pages/*.js`、`docs/docs-manifest.js` 与 `docs/search-index.js` 都由 `scripts/docs/build-pages.mjs` 从仓库真实 Markdown / LICENSE 预渲染生成，不要在官网脚本里直接编辑这些产物；改动源文档后运行 `npm run docs:pages` 重新生成。
- 全局搜索（header 按钮或 `Ctrl/Cmd+K`）读取 `docs/search-index.js`：文档按 h1–h4 分块、剔除代码块、每块截断到 700 字；`changelog` 与 `license` 设块数上限以控制索引体积。站点章节条目也在同一索引里，构建期从 `build-pages.mjs` 的 `SITE_SECTIONS` 生成。
- 新增官网 section 时，除了 `docs/index.html` 的导航与 i18n 键，还要在 `SITE_SECTIONS` 补一条，否则搜索搜不到该章节；`site-release-sync` 门禁会检查索引与文档清单是否一致。
- 搜索结果中的文档走 `#doc/<slug>` 深链并高亮关键词，章节走锚点滚动；两者共用 `site.js` 的 `openDocBySlug` 与 i18n 文案。

## 概览区社会证明（访问统计 + GitHub Star）

- 访问统计与 Star 数是 `#overview` 里的两张静态卡，不放页脚、不做悬浮 HUD；`site-release-sync` 会校验 `#sitePulse` 与 `#starPulse` 必须在 `#overview` 内、页脚不得再出现统计块。
- 访问统计走**第一方多站点计数 Worker**（`stats.hongmaple.top`，源码与 `SITES` 白名单在 `E:/project/maple/ai-game-box/stats-worker/`，一个 Worker + 一个 KV 给多个项目分账；本站 `?site=scale-engine` 独立账本，KV 键带 `<site>` 段）。四格 HUD 首行 PV · UV · 在线、次行「今日」（取 `todayUv`），`tabular-nums`；状态 `loading → ready | offline`，在线 0 人时 `data-online="idle"` 指示灯置灰停动画；脚注声明「自建聚合计数 · 无 Cookie · 不采集个人信息」。
- 前端四项防污染闸：本地预览只读不写、`document.prerendering` 不计数、`navigator.webdriver` 不计数、同标签页会话 `sessionStorage` 只 hit 一次（其余走 60s 缓存）；`GET /api/stats?site=scale-engine` 纯读、`POST /api/hit?site=scale-engine` 才计数（body `{ vid }`，超时 12s）；必须校验 `r.ok`、`j.ok === true`、`j.site === TELEMETRY_SITE`，不符按失败显示 `—`；POST 失败退化一次纯 GET，都失败显示 `—`，绝不写死或本地自增伪造。**不接第三方计数脚本（Vercount/GA/busuanzi）**，Worker 独立于静态站部署、不随静态站发版。
- GitHub Star 数由 `site.js` 主读 `https://img.shields.io/github/stars/<owner>/<repo>.json`（服务端缓存 30 分钟、CORS 开放，不占用访客 IP 的 GitHub 匿名配额 60 次/小时），失败回落 `https://api.github.com/repos/<owner>/<repo>` 的 `stargazers_count`，并用 `sessionStorage` 做 30 分钟短缓存；两端都 403/离线/字段异常时保留中性占位 `—`，同时保留直达 GitHub 的 Star CTA，不写死数字、不用 localStorage 自增伪造。**不要只依赖 GitHub 匿名 API**：国内共享出口 IP 极易触发 403 限流导致显示 `—`，必须有 shields.io 这类服务端缓存主端点。
- 改这两张卡的 HTML/CSS/JS 时，必须同步 bump `docs/index.html` 里的 `?v=`，否则浏览器/CDN 会继续给旧资源。

## 国际化防溢出与内容驱动折叠

- 英文文案约为中文的 1.5–2 倍长，固定 px 断点折叠导航只适合中文：以 10 项平级导航为例，英文自然宽约 670px、中文约 460px，在 1440px 视口下英文导航项被 flex 压缩、`white-space:nowrap` 文字会盖到右侧 Search / 语言 / GitHub 按钮上（仍在 header 宽度内，`header.scrollWidth` 不变，真正的信号是 `nav.scrollWidth > nav.clientWidth`）。
- `site.js` 的 `bindNavToggle()` 用 `syncNavMode()` 按内容真实宽度折叠：临时移除 `.nav-compact`，测 `nav.scrollWidth > nav.clientWidth + 1`，再给 `.header-inner` 加/去 `.nav-compact`；在初始化、`resize`、`document.fonts.ready` 与每次语言切换后重测。`site.css` 用 `:where(.header-inner.nav-compact)` 保持与 `@media (max-width:1120px)` 相同的特异性，不覆盖 `@media (max-width:620px)` 的两列展开网格；媒体查询块作为无 JS 兜底保留，折叠仍禁用 `display:none`。
- 所有会国际化的 flex 子项必须有收缩/断行路径：容器 `min-width:0`、次要文案 `text-overflow:ellipsis`、自由文本与含长路径/URL/反引号的列表项 `overflow-wrap:anywhere`；品牌/赞助商名 `flex:0 0 auto` 优先完整显示，由 pitch 省略；避免给会变长的标签列固定 `flex:0 0 <px>` / `min-width:<px>`。
- 门禁：`npm run docs:i18n-layout`（`scripts/release/verify-i18n-layout.mjs`）用真实浏览器覆盖 `en`/`zh` × 1440/1120/900/620/390px 与 1320px 动态中英切换，断言无横向滚动、无非滚动区溢出、无越界、无 header 组重叠、无 JS 报错；`site-release-sync` 的 `I18N_LAYOUT_*_MARKERS` 静态校验内容驱动折叠与溢出防线不被静默移除。**只测中文或只测桌面会漏掉英文重叠**，改导航/文案/CSS 后务必双语多宽度实测并 bump `?v=`。

## 双托管官网部署（GitHub Pages + Cloudflare Pages）

- 推送 `master`/`main` 且改动 `docs/**` 时，同时触发 GitHub Pages（`.github/workflows/docs.yml`）与 Cloudflare Pages（`.github/workflows/deploy-cloudflare-pages.yml`）。
- 首次启用 Cloudflare Pages 自动部署前，运行 `scripts/setup-secrets.cmd`（底层 `scripts/setup-secrets.mjs`）交互式加密写入 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`（缺失 Secrets 时 Actions 会明确失败并提示初始化，不静默跳过）。
- 本地按需双端同步可运行 `scripts/release-both.cmd` / `deploy-site.ps1` / `node scripts/deploy-site.mjs --target both`（无 Wrangler 配置时默认选用 `cf` CLI，有 `wrangler.toml`/`wrangler.jsonc` 时走 `wrangler`，支持 `--domain` 与 `--pages-domain` 分开绑定）。

## 常见误区

- `make gate-workflow` 通过，不代表代码质量通过。
- `make gate-quality` 通过，也不代表你已经记录了风险、回滚和未验证项。
- `G8` 会检查改动过的 Markdown 和工作流文档卫生，不替代业务验证。
- `--dry-run` 只能证明入口存在，不能写成“测试通过”。
- 不要把 `.claude/worktrees/`、`.agent/state/`、日志或截图提交进仓库。
