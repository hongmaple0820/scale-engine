---
trigger: always_on
---
# SCALE 工程宪法（精简常驻版）

> 细分规范按需读取 `standards/modules/*.md`（`product-requirements` / `architecture-patterns` / `coding-craftsmanship` / `ui-ux-discipline` / `resource-governance` / `install-release-lifecycle`）。

1. **目标忠实**：需求/原型是唯一事实源；动工前先复述目标、矛盾与非目标，有歧义逐题澄清不猜着写。
2. **UI 与文案克制**：按原型还原布局与状态（空态/加载/错误）；面向用户的文案禁用内部字段/状态码，不加多余提示小字。
3. **根因与 KISS**：先查调用链归属层，拒绝表面凑合补丁与过度抽象；同类分支 ≥ 3 再引入策略/适配器收敛。
4. **单一事实源 (DRY)**：写前先搜公共模块与字典；业务枚举/阈值严禁双端硬编码。
5. **工程质量**：单函数 ≤ 80 行、嵌套 ≤ 3 层；关键导出与复杂边界写明「为什么」。
6. **全链路与资源卫生**：口径变更同步前后端与文档；临时脚本/截图放 scratch 目录，禁入业务仓与 Git。
7. **实证交付与进化**：未跑通构建/测试禁报完成；高频拦截与教训经审核后晋升为 Shield 硬门禁。
