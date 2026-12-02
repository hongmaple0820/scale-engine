---
name: standards-review
description: Use when the user wants to review pending evolved coding standards, add/edit/enable/disable custom engineering rules, sync global rules across agents, or rollback a rule change.
---
# 对话内规范审核与自定义管理流程

当用户说「审核规范」「查看待定规范」「加一条规范」「禁用某条拦截规则」「回滚规范」或「同步全局规范」时执行：

1. **查看待审核候选**：运行 `scale standards review --list --json`，向用户逐条展示候选 ID、标题、触发证据、建议规则文本。
2. **逐条确认决策**：询问用户对每条候选的选择：`approve`（直接批准）、`edit-approve`（修改后批准）、`shadow`（灰度观察不拦截）、或 `reject`（拒绝）。
3. **执行审核与自动同步**：运行 `scale standards review <id> --decision <...> [--text "..."] --rationale "..."`，系统会自动快照、写入自定义层并同步全部已安装 Agent。
4. **自定义增删改与开关**：
   - 新增/修改：`scale standards add --id <id> --title "..." --category <cat> --severity block|warn --guidance "..." [--pattern "<regex>"]`
   - 开关：`scale standards disable <id>` / `scale standards enable <id>`
   - 回滚：`scale standards rollback <audit-id>`
   - 手动全同步：`scale sync-global`
