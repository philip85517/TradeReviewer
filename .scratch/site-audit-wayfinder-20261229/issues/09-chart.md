# 散点边界和可读数据如何共同呈现

ID: 09-chart
Labels: wayfinder:prototype
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

在哪些视宽按像素预留边距，数据表保留展开还是可折叠？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · VIS-P0-1 散点与表格。仅复核与决策，不实施变更。

## Blocked by

- [现行界面契约和数据请求能支持哪些原始判断](03-surface.md)

## 验收标准与反例

- [ ] 提交极值点、密集点、键盘访问与表格开合的同态设计供用户确认。
- [ ] 保留真实用户答复及反例。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。补 1440×900、749×699、390×844 下的总体图、市场图、焦点框与表格收起、展开图。当前总体图边长 1204，限制可视高度时保留热区和键盘反馈。候选方案仍待确认。
