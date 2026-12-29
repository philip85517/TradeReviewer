# 跨账户指标应按哪些回合和金额计算

ID: 22-samples
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

切换汇总层级后，净额、胜率、收益率和模式指标各自纳入哪些样本？

## Scope / Refs

[分析范围与证据矩阵](../DESIGN-COVERAGE.md) · UX-P0-1。仅讨论全部账户与单账户汇总及可切换报告计价带来的设计取舍，暂不实施。

## Blocked by

- [分析结论应以哪个账户和计价范围为准](04-scope.md)
- [跨币种汇总应使用哪一版汇率](21-fx.md)

## 验收标准与反例

- [ ] 核对回合去重、持平、未平仓、无成本、缺汇率和无分母。不同规模的两组不能直接平均百分比。按[已确认的样本展示方式](04-scope.md)核对各页范围总数等于有效数加排除数，多重原因不重复计数。展开后可追溯至回合。分别验证无交易、有效 0/5 与有效样本净额为零。
- [ ] 保留真实用户答复、反例和独立 Resolution。
