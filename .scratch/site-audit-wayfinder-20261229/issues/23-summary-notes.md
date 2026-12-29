# 汇总总结与单组草稿如何隔离和恢复

ID: 23-summary-notes
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

按[已确认的归属规则](04-scope.md)，不同范围与期间分别保存总结和草稿，同一范围与期间切换报告计价时共用文字，保留撰写时的计价。如何处理跨计价继续编辑、期间滚动、账户新增、数据修订和旧记录恢复？

## Scope / Refs

[分析范围与证据矩阵](../DESIGN-COVERAGE.md) · UX-P0-1。仅讨论全部账户与单账户汇总及可切换报告计价带来的设计取舍，暂不实施。

## Blocked by

- [分析结论应以哪个账户和计价范围为准](04-scope.md)

## 验收标准与反例

- [ ] 核对未保存草稿和已保存总结在三种报告计价间切换时文字及撰写计价保持不变。明确旧记录缺少撰写计价时的展示规则。
- [ ] 保留原有单组草稿身份，核对汇总、单户和单组之间的切换、保存失败、刷新及历史版本。涉及持久化须遵守数据库政策。
- [ ] 保留真实用户答复、反例和独立 Resolution。
