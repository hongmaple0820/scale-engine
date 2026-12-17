# 平台清单维护指南（Marketplace Catalog）

各 Agent 平台（Claude Code / Antigravity 等）的插件清单与双语展示文案，统一由**单一数据源**生成，禁止手工编辑产物。

## 单一源

- `catalog/source.json`：作者、仓库地址、star 引导、截图、中英双语的标语 / 描述 / 亮点 / 插件清单，全部只在这里维护。
- 新增或改文案，只改这个文件。

## 产物（由源生成，勿手改）

- `.claude-plugin/marketplace.json`
- `.claude-plugin/plugin.json`
- `catalog/LISTING.md`（中文展示文案）
- `catalog/LISTING.en.md`（英文展示文案）

具体产物集合由 `catalog/source.json` 的 `platforms` 字段决定。

## 命令

```bash
npm run marketplace:sync    # 改完 source.json 后重新生成产物
npm run marketplace:check   # 校验产物与源一致（CI / 发版门禁）
```

`marketplace:check` 已接入 `docs:health`，因此会随 `release:check` 自动执行。任何手工改动产物而未更新源，都会导致门禁失败——这是刻意设计，用来根治多份平台清单各自漂移、长期不更新的问题。

## 作者与署名

作者统一为「鸿枫 / hongmaple」，仓库 `https://github.com/hongmaple0820/scale-engine`；这些值从 `catalog/source.json` 的 `pack.author` / `pack.links` 读取，不要再在产物里单独写死（尤其不要出现上游 `yeachan-heo` 的旧地址）。
