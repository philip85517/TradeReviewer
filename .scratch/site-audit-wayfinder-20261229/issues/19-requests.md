# 怎样选择分析与交易库的请求策略

ID: 19-requests
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

按哪种证据采用按需读取、同键复用、批量查询或列表窗口？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · PERF-P0-3 分析请求、PERF-P1-1 目录请求、PERF-P1-3 列表窗口。仅复核与决策，不实施变更。

## Blocked by

- [请求重复和取消对用户等待有多大影响](15-network.md)

## 验收标准与反例

- [ ] 保留写语义、取消、部分失败和最新结果，滚动定位及多选不能丢失。
- [ ] 保留真实用户答复及反例。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。候选方案仍待确认。
