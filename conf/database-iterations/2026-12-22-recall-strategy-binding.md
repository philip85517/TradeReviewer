# Recall 策略绑定持久化格式说明（无 DDL）

2026-12-22，票据 10 / AC1，store10。此迭代不改变 SQLite schema、迁移版本或原始交易事实；它扩展 `recall_documents.draft_json` 与 `finalized_json` 的可选 JSON 内容，新增顶层 `strategyBinding`。

## 影响与兼容

- 受影响对象：`recall_documents.draft_json`、`recall_documents.finalized_json`；无新增表、列、索引、触发器或回填。
- 新字段包含不可变 `strategyId`/`strategyVersionId`/`strategyVersion`、绑定时规则快照、pre-entry 检查游标，以及按 `decisionId` + `executionIds[]` 记录的 post-review 退出检查和 `comparedPlanVersionId`。
- 旧文档缺少 `strategyBinding` 时继续通过严格校验、读取、编辑和保存；旧程序读取新文档时可能忽略该可选字段，因此回退时必须避免用旧程序再次保存覆盖新字段。
- finalized 文档与 draft 通过现有 CAS 保存链分别保留绑定快照；完成态复制到 `lastCompleted`，不会改写已绑定版本，也不会从当前策略版本重读规则。
- 非法策略身份、规则检查键、退出决策/成交归属、游标或时间戳在文档边界拒绝；既有 revision CAS（409）不变，冲突不覆盖本地草稿。

## 验证与部署门禁

实现仅在独立临时 SQLite fixture 中验证旧文档兼容、策略快照保存/重读、退出身份校验、完成态保留及 stale revision 冲突；未修改部署版本数据库或 worktree 维护测试库。

本分支包含数据库持久化格式迭代；提交远端前须从最新部署版本做 WAL-aware 可恢复备份，在独立副本演练格式读写/回退，再按数据库政策完成部署版本同步、切换与一致性验收。测试版本或本报告的通过不代表部署版本已同步，也不授权推送。
