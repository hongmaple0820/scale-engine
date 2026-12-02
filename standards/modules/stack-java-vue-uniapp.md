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

## 3. uni-app 小程序（C 端）
- **跨端兼容**：**iOS 真机不支持 `new Date("yyyy-MM-dd HH:mm:ss")`**，必须统一走项目公共日期解析工具替换为 `yyyy/MM/dd HH:mm:ss` 后再解析。
- **请求与环境变量**：注意构建脚本中的环境注入方式（若脚手架忽略 `--mode`，遵循 `package.json` 约定的 `APP_ENV`）。
- **样式与性能**：避免在模板中写复杂计算表达式，长列表分页加载，按钮防连点。
