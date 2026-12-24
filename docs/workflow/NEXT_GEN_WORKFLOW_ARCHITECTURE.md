# 下一代百倍效能工程工作流架构（Next-Gen Workflow Architecture）

本文档综合 **SWE-agent ACI**、**Agentless**、**OSWorld**、**OmniParser**、**Agent S**、**Voyager**、**MemGPT / HippoRAG / A-MEM**、**DSPy MIPROv2 / TextGrad** 与 **MAST** 等前沿论文，将「效果 × 速度 × 质量稳定性」系统化落地为 `SCALE Engine` 与伴生技能库 [hongmaple0820/skills](https://github.com/hongmaple0820/skills)（`maple-skills` 插件）的 8 维工程闭环。

---

## 1. 八大维度能力矩阵与实证闭环

| 维度 | 论文 / 标杆依据 | 核心架构机制 | SCALE & `maple-skills` 落地入口 | 预期效能收益 |
| :--- | :--- | :--- | :--- | :--- |
| **1. ACI 代码搜索与定位** | SWE-agent (NeurIPS'24)、Agentless | 广度收敛 (`files_with_matches`/CodeGraph) → `quick_outline` 骨架 → `<=200` 行并行切片 → 带内联校验的批量编辑 | `agy-fast` (`batch_search` / `quick_outline` / `apply_edits`)、`agentic-workflow-and-swarm` | 探索轮次从 15+ 降至 2–3 轮；上下文消耗下降 70%+ |
| **2. 跨 OS 电脑控制** | OSWorld (NeurIPS'24)、OmniParser、Agent S | L1 语义树（UIA/AX/DOM）→ L2 SoM ID 定位 → L3 DPI 锁定坐标兜底；绝不绕过人机校验 | `computer-use-and-e2e`（`references/perception-and-grounding.md`） | 告别跨屏与 DPI 缩放盲点偏移 |
| **3. E2E 与视觉缓存卫生** | OSWorld Execution Eval、Agent S | 后置状态断言（DOM/HTTP/DB/文件）；禁 `waitForTimeout`；`>150k` tok 批量截图委派子 Agent 回传纯文本 | `scale qa audit`、`scale qa evidence`、`computer-use-and-e2e` | 消除假阳性 E2E 与 3–7× TTFT 缓存雪崩 |
| **4. UI 设计与窄屏纪律** | 工程手册风 + iOS 26 液态玻璃三层材质 | 单强调色防紫蓝霓虹；`390px` 导航禁 `display:none`；浅深×中英四组合回归；单层 `backdrop-filter` | `fe-design-discipline`（`scripts/fe-design-audit.mjs`）、`check-site-sync.mjs` | 零 AI 模板味，移动端零横向溢出 |
| **5. 三层认知-程序化记忆** | CoALA、MemGPT、HippoRAG、A-MEM、Voyager | 情节日志 → Memloom `file#Symbol` 反腐烂语义图谱 → 高置信度本能晋升为可执行 Skill | `scale cortex extract` → `scale cortex memloom-sync` → `scale cortex promote --to-skill`（`SkillPromoter.ts`） | 经验不再停留在一次性总结文档，自动固化为可执行技能与负向门禁 |
| **6. 编译型提示词工程** | DSPy MIPROv2、TextGrad、pstack 2.0 | `align → reframe → sharpen → /bro → arena` 五原语 + 触发边界/坏样本反例驱动修订 | `scale define`、`scale prompt optimize`、`scale prompt eval`、`evals/triggers.json` | 提示词可量化回归，零关键词堆砌 |
| **7. 反 MAST 多 Agent 协作** | MAST (1,600 轨迹 14 类失效分类) | Lane 文件互斥表 + 结构化 Handoff 契约 + 作者/`@verifier` 读写分离独立审校 | `scale orch audit`（`SwarmContractAudit.ts`）、`TEAM_ORCHESTRATION_PLAYBOOK.md` | 预防多写者覆写冲突与同上下文自审放行 |
| **8. Skills 插件化治理** | 纠错倒金字塔 + 插件隔离分发 | `maple-skills` 插件隔离 500+ 扁平噪声；`.scale/skills.lock.json` SHA-256 锁定；包质量审计 | `scale skill audit`、`scale skill lock`、`scale doctor skills`、`scale verify --orch-gate block --e2e-gate block --skills-lock-gate block` | 消除宿主上下文截断，技能版本与哈希可复现 |

---

## 2. 「经验 → 本能 → Skill → 锁文件 → 门禁」端到端闭环

```text
[1] 运行实证采集 (scale gate / runtime record)
        │
        ▼
[2] 模式抽取与复盘 (scale cortex extract / evolve)
        │   └─ 置信度 >= 0.8 且观测 >= 2 次
        ▼
[3] 程序化技能晋升 (scale cortex promote --to-skill)
        │   └─ 自动脱敏本机路径，生成 SKILL.md + references/evidence.md + evals/triggers.json
        ▼
[4] 质量与触发双层门禁 (scale skill audit --package-dir / skills-health.mjs)
        │   └─ 校验 Frontmatter、断链/孤儿、本机路径零泄漏、触发召回 >= 0.8、坏样本拦截
        ▼
[5] 插件化分发与确定性锁定 (install-plugin.mjs + scale skill lock --check)
            └─ 隔离全局噪声目录，校验 .scale/skills.lock.json SHA-256 零漂移
```

---

## 3. 常用联动命令速查

```bash
# 1. 把高置信度 Cortex 本能晋升为脱敏后的可复用 Skill 草稿
scale cortex promote --to-skill --min-confidence 0.8 --dir .

# 2. 对独立技能仓库或单个 Skill 目录运行质量与防泄漏审计
scale skill audit --package-dir "<skills-repo-or-dir>" --json

# 3. 为当前项目生成并校验技能依赖锁文件（.scale/skills.lock.json）
scale skill lock --dir .
scale skill audit --dir . --check-lock

# 4. 诊断全局技能目录是否超出 150 个导致宿主截断
scale doctor skills

# 5. 运行仓库治理与反 MAST 多 Agent 协作契约审计
scale orch audit --dir . --json
scale orch audit --dir . --contract "<swarm-contract.json>" --strict --json

# 6. 运行 E2E ACI 脚本静态审计与脱敏失败证据包生成/校验
scale qa audit --dir tests --json
scale qa evidence --scaffold "<bundle-dir>" --target "http://localhost:3000" --step "login" --error "timeout" --json
scale qa evidence --validate "<bundle-dir>" --json

# 7. 运行全链路阻断式验证门禁（协作契约 + E2E 静态审计 + 技能锁校验）
scale verify --orch-gate block --e2e-gate block --skills-lock-gate block

# 8. 同步 Cortex 情节本能与 Memloom 语义记忆图谱
scale cortex memloom-sync --dir . --json

# 9. 运行提示词/Skill 双层触发与行为评测及 A/B 变体对比
scale prompt eval --skill-dir "<skill-dir>" --json
scale prompt eval --spec "<spec.json>" --compare "<candidate.json>" --min-score 80 --json
```

---

## 4. 跨平台 CI 兼容语义说明

- **技能锁 CI-safe 校验（`verifySkillsLock` / `NextGenVerifyGates`）**：当 `includeGlobalRoots: false`（如 `scale skill audit --check-lock --ci`、`scale skill lock --check --ci` 或仓库自检测试显式传入 `skillsIncludeGlobalRoots: false`）时，仅校验项目本地技能根；若 `.scale/skills.lock.json` 中的条目指向机器本地全局目录（`~/` 或 `<external-skill-root>`）且本地根不可解析，则跳过而不误报 `missing-dir`。项目本地条目与 `includeGlobalRoots: true` 的全量校验仍严格阻断漂移。
- **Linux 无头环境干跑语义（`LinuxDesktopBridge`）**：无 `DISPLAY`/`WAYLAND_DISPLAY` 时，默认构造与 `enableLive: true` 仍保持 `available: false` 并拒绝非干跑输入动作（fail-closed）；仅当显式以 `enableLive: false` 创建离线安全干跑桥（`CapabilityRegistry` 默认配置）或动作显式携带 `dryRun: true` 时，返回 `available: true, mode: 'dry-run'` 与 `dryRun: true` 模拟结果。
- **官网门禁作用域（`check-site-sync.mjs`）**：`checkQuickJumpDiscipline()` 将 `prefers-reduced-motion: reduce` 与滚动实现断言限定在 `bindQuickJump()` 函数体内，避免其他模块（如轮播逻辑）造成假绿；概览统计门禁与测试用例统一对齐第一方 Worker HUD（`#hud-telemetry-pv` / `https://stats.hongmaple.top`）。
