---
name: requirement-fidelity
description: Use before coding or modifying any feature/UI to align strictly with prototypes, PRDs, and user prompts, preventing invented features, unsolicited hints, and requirement misinterpretation.
---
# 需求对齐与原型忠实检查表

在编写或修改任何业务代码前执行以下核对：

1. **提取显性清单**：逐条列出用户提示词与原型中的功能点、字段、按钮、文案与状态。
2. **锁定禁动边界**：明确本次哪些端、表、接口、页面**不改**。
3. **检查现状冲突**：若当前代码/数据库与需求口径不一致，列出冲突并给选项让用户拍板，禁止私自打写死补丁。
4. **禁止擅自加戏**：原型未要求的小字提示、副标题、顺带重构一律不做；若发现潜在问题 B，完成 A 后列清单汇报。
5. **收尾逐条对照**：交付前逐条对照需求清单确认零遗漏、零越权。
