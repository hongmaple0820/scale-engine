---
name: ui-copy-discipline
description: Use when building or editing frontend pages, forms, tables, or admin/mini-program UIs to ensure intuitive UX, proper defaults, zero unsolicited hint text, and consistent business terminology.
---
# UI 交互易用性与文案纪律

1. **禁多余小字**：原型没有的 `form-hint`、灰色小字说明、多余 `<el-alert>` 一律不加。
2. **禁暴露实现细节**：界面和提示禁用 `tb_*`、`config_json`、`定时任务 12:00`、「不涉及资金」等技术或内部口径。
3. **全链路术语统一**：按钮、表头、弹窗、CSV 导出文件名、后端报错与 `@OperLog` 保持同一业务名词。
4. **人性化交互**：列表/统计页默认选中最近一期有数据期次；危险操作二次确认；提交按钮带 loading；空态给出明确原因；优先复用项目组件库与 Element Plus / uni-app 原生组件。
