# SCALE Engine Unified AI OS Studio — 7 日生产就绪与优化方案

> 基于 `/grill-me` 全部 12 项已锁定决策制定。目标：7 天内串行推进，消除已知缺陷与技术债，补齐 60%+ 测试覆盖率并交付 6 项核心体验升级，使 Unified AI OS Studio 达到内部团队生产就绪状态。

---

## 1. 核心目标与约束

- **核心目标**：快速修复已知缺陷并补齐测试，1 周内达到生产就绪状态，消除技术债。
- **目标用户**：项目负责人与核心团队成员（内部狗粮阶段，优先解决实际痛点）。
- **推进节奏**：严格串行推进（Day 1 → Day 2–3 → Day 4–5 → Day 6–7），每项功能完成后小步提交（需用户确认后执行 `git commit`）。
- **合规红线**：
  - 未经用户明确同意，严禁执行 `npm install`、`git push`、删除数据或修改禁区目录（`.env*`、`secrets/`、`migrations/`、`dist/`、`node_modules/`、`.scale/audit/` 等）。
  - 遵循 SCALE 工程宪法：单函数 `<= 80` 行、嵌套 `<= 3` 层、公共导出 API 附中文 JSDoc、UI 不添加原型/需求外的说明性小字。

---

## 2. 7 天串行排期与里程碑

### Day 1：P0 修复 — Shield Windows Git E2E 拦截缺陷
- **优先级**：P0（立即修复，消除 CI/CD 红灯）。
- **已知问题**：`tests/shield/shieldE2E.test.ts` 中 `allows safe commands via subprocess`（L152）在 Windows 下返回 `exitCode = 1`（预期 `0`）。
- **涉及文件**：
  - `src/shield/PolicyCompiler.ts`
  - `tests/shield/shieldE2E.test.ts`
- **交付标准**：
  - 定位并修复 Windows 下 `shield-pre-tool.cjs` 对安全命令误判或 `dirty_tree`/Git 路径探测失败的根因。
  - `node scripts/workflow/run-vitest.mjs tests/shield/shieldE2E.test.ts` 全部用例通过，退出码为 0。

### Day 2–3：补齐核心测试与覆盖率基线（目标 ≥ 60%）
- **测试范围**：
  1. **Backend Facade 层**：`CommandCenterFacade`、`WorkflowFacade`、`IntegrationsFacade`、`KnowledgeStudioFacade`、`GovernanceSelfHeal`。
  2. **Frontend `KnowledgeView` 核心交互**：基于 Vitest + `@testing-library/preact`（需用户批准安装 `@testing-library/preact` 及 DOM 测试环境如 `happy-dom`/`jsdom`，以及覆盖率插件如 `@vitest/coverage-v8`（若尚未安装））。
- **Day 3 中期检查点（硬门禁）**：
  - Shield E2E 全绿。
  - Facade 层 + `KnowledgeView` 核心交互测试全部通过。
  - 运行 `vitest --coverage`，确认覆盖率趋势与基线达标（最终整体目标 ≥ 60%）。

### Day 4–5：MemoryBrain 节点搜索与分页
- **方案约束**：纯前端内存搜索 + 分页，不改动后端接口。
- **涉及文件**：
  - `dashboard/mcp-app/src/views/KnowledgeView.tsx`（`MemorySubView`）
  - 对应前端单元测试文件
- **功能要点**：
  - 关键词即时过滤（匹配节点标题/标签/摘要）。
  - 客户端分页控制（页码切换、每页条数与总数显示）。
  - **性能基准**：前端内存搜索过滤耗时 `< 100ms`（需补充性能基准测试断言）。

### Day 6–7：其余 5 项核心体验与闭环功能交付
> **Day 6 早上重估门禁**：在 Day 6 开始前结合 Day 1–5 实际消耗与覆盖率状态，重估以下 5 项在 2 天内交付的可行性，必要时同步用户裁剪或排优先级。

1. **Media 工坊升级为支持创建任务**：
   - 将 `KnowledgeView.tsx` 中的 `MediaSubView` 从只读展示升级为支持提交创建任务，并与后端 `KnowledgeStudioFacade` / Media 工具链路打通。
2. **AgentOS 任务失败自动跳转到 Shield 拦截记录**：
   - 在 `WorkView.tsx`（`AgentOsTasksSubView`）中，当任务状态为失败且关联 Shield 拦截时，支持一键/自动联动跳转至治理视图的 Shield 拦截记录并定位上下文。
3. **健康分值趋势图交互升级**：
   - 将 `CommandView.tsx` 中的静态 SVG `Sparkline.tsx` 升级为可交互趋势图（hover 节点展示具体分值与时间点、清晰视觉反馈）。
4. **首次打开引导提示与操作演示**：
   - 为新用户首次打开 Unified AI OS Studio 提供轻量化引导提示与关键工作流操作演示（支持跳过与状态持久化，不干扰日常老用户操作）。
5. **前端交互单元测试与文档收口**：
   - 为上述新增交互补齐单元测试。
   - 更新 `README.md` 与关键功能 inline 中文注释。

---

## 3. 总体验收标准（Day 7 交付门禁）

1. **功能单测全绿**：6 项新功能及 Day 1 Shield 修复均具备对应单元测试且全部通过。
2. **全仓回归通过**：`npm run typecheck && npm run lint && npm run build && npm run docs:health && npm run learning:health && npm test` 全部通过。
3. **覆盖率达标**：`vitest` 覆盖率报告显示整体/目标范围达到 **≥ 60%**。
4. **性能达标**：MemoryBrain 前端搜索性能基准测试 `< 100ms`。
5. **跨浏览器兼容性**：在 Chrome、Firefox、Safari 下验证 Studio 页面布局与核心交互无异常。
6. **真机人工验收**：在 Antigravity 实际宿主环境中手动验收 Unified Studio UI 交互闭环。
7. **文档同步**：`README.md` 与关键函数/模块 inline 注释已更新。

---

## 4. 风险缓解与协作纪律

- **Day 3 中期门禁**：Shield + 核心测试未过绝不进入 Day 4 功能开发。
- **Day 6 早间重估**：若前 5 天出现延期，Day 6 早上立即与用户对齐剩余 5 项的取舍。
- **每日同步**：每日结束同步当日完成项、实测输出与次日阻塞点。
- **待用户批准的依赖安装**：Day 2–3 启动前需确认安装 `@testing-library/preact` 及 DOM 测试环境（如 `happy-dom` 或 `jsdom`）。
