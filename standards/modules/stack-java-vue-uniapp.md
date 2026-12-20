# 技术栈专项规范：Java/Spring Boot · Vue 3 · uni-app (`stack-java-vue-uniapp`)

## 1. Java / Spring Boot / MyBatis-Plus（遵循阿里巴巴 Java 开发手册）
- **命名与分层**：`Controller` → `Service`（接口）→ `ServiceImpl` → `Mapper/Dao`；VO/DTO/Domain 职责分离，禁止把数据库 Entity 直接暴露给前端敏感字段或用 `Map<String, Object>` 代替明确返回体。
- **日期与空指针**：统一使用 `java.time`（`LocalDateTime`/`LocalDate`）或项目统一工具，注意时区（`GMT+8`）；集合判空、数字拆箱防 NPE（`Objects.equals`、`Boolean.TRUE.equals`）。
- **SQL 与事务**：严禁字符串拼接 SQL（防注入）；事务注解 `@Transactional(rollbackFor = Exception.class)` 只加在写编排方法上，避免长事务内调用外部 HTTP。
- **日志与异常**：业务拦截抛 `ServiceException`（给出清晰中文提示）；使用 `log.info/warn/error` 占位符输出关键 ID，禁止 `System.out.println` 和打印密钥/手机号原文。

## 2. Vue 3 + Vite + Element Plus（运营后台）
- **组件写法**：统一 `<script setup>`，按 `imports → props/emits → reactive state → computed → methods → lifecycle` 顺序组织；复杂状态/请求抽成 `src/composables/useXxx.js`。
- **请求与状态**：所有接口放 `src/api/` 并写 JSDoc；提交按钮必须绑定 `:loading` 防连点；导出下载记得 `URL.revokeObjectURL` 释放内存。
- **样式与 UI**：优先复用项目公共组件（如 `ProTable`、`StatusTag`、`PageHeader`）和 Element Plus Token，不手写冗余行内样式和多余 `form-hint`。

## 3. uni-app / uni-app x 小程序（C 端）
- **UTS 强类型与模板传参防御**：严禁用宽泛 `as TargetType` 绕过编译器检查；字面量优先显式声明类型变量；模板传参严格区分数值绑定与字符串（例如 `:block-size="16"` 而非 `block-size="16"`）；对空值、数组越界、NaN 与异常返回做显式防御。
- **跨端兼容与动态布局**：**iOS 真机不支持 `new Date("yyyy-MM-dd HH:mm:ss")`**，必须统一走公共日期解析工具替换为 `yyyy/MM/dd HH:mm:ss`；`uni-app x` 避免依赖支持度不一致的 `vh`/`%`，改用 `uni.getWindowInfo()` 动态计算像素；自定义顶栏避让 `uni.getMenuButtonBoundingClientRect()` 胶囊安全区。
- **隐私合规与性能体积前置**：冷启动严禁强弹授权框，统一采用「用户主动点击 → 按需申请最小权限（如模糊定位）」；重渲染模块（WebGL2/Canvas/3D）与低频重页面拆入独立分包或懒加载 chunk，高频绘制限 DPR 上限与节流，主包严控体积阈值。
- **静态门禁与全端构建**：按 `tsc --noEmit` → 平台 LSP 静态扫描（如 HBuilderX `cli lsp lint`）→ `node --check` 顺序拦截；合入前绝不只信 Dev Server 热更新，必须跑全目标端（微信/支付宝/Web）生产构建并核对时间戳、体积与路由注册表；若脚手架忽略 `--mode`，遵循 `package.json` 约定的 `APP_ENV`。
