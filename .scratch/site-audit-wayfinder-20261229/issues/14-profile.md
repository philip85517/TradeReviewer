# 怎样区分计算复用和发布写入成本

ID: 14-profile
Labels: wayfinder:task
Parent: [全站审计复核与修复路线](00-map.md)
Mode: AFK
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

需要怎样的隔离对照才能区分无变化、单一变化与全量发布的耗时？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · PERF-P0-1 发布事务、DB-P0-3 缓存边界。仅复核与决策，不实施变更。

## Blocked by

- [部署库的空间、写入和账户重名有哪些直接证据](01-storage.md)
- [发布耗时、日志和构建产物能证明哪些根因](02-release.md)

## 验收标准与反例

- [ ] 在隔离库取得同结果的完整操作剖析，列出写行数、事务持锁、WAL、GC 和日志耗时。
- [ ] 保留隔离样本、路径、分母、失败与未验证项。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。候选方案仍待确认。
