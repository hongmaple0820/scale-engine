---
name: reuse-first
description: Use before creating any new utility, component, composable, service, or handler to search existing code, extract shared logic on second occurrence, and apply clean architecture and design patterns.
---
# 编码前复用检索与架构设计指引

1. **先搜再写**：检索 `utils/`、`components/`、`composables/`、`common/`、`constant/`、`service/` 与字典枚举，能复用或参数化扩展绝不重写。
2. **单一数据源**：业务金额、名次、阈值、状态枚举必须来自后端配置/字典，禁止前端写死。
3. **二次即抽离**：相同逻辑或 UI 结构第 2 次出现立即抽到公共模块。
4. **复杂度与注释**：函数 ≤ 80 行、嵌套 ≤ 3 层（优先早返回）；公共类/方法写中文 Javadoc/JSDoc 说明「为什么」与业务口径；同类分支 ≥ 3 且持续扩展时用策略/模板方法/工厂模式消除分支膨胀。
