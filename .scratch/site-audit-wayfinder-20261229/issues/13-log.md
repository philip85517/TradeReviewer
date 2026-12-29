# 如何限制日志并保留可诊断性

ID: 13-log
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

哪些聚合字段足够定位慢发布，详细信息何时可留存？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · PERF-P0-2 发布日志。仅复核与决策，不实施变更。

## Blocked by

- [发布耗时、日志和构建产物能证明哪些根因](02-release.md)

## 验收标准与反例

- [ ] 确认脱敏、单行上限、轮转责任与错误重试证据，禁止默认记录明细。
- [ ] 保留真实用户答复及反例。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。候选方案仍待确认。
