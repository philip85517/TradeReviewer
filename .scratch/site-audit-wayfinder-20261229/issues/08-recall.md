# 复盘返回与未写草稿怎样区分正常和异常

ID: 08-recall
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

不同入口的返回目的地和空草稿响应契约如何选？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · UX-P1-2 复盘返回。仅复核与决策，不实施变更。

## Blocked by

- [现行界面契约和数据请求能支持哪些原始判断](03-surface.md)

## 验收标准与反例

- [ ] 区分直达、从交易库进入、无草稿、未知回合和存储失败，保留筛选、勾选与焦点。
- [ ] 保留真实用户答复及反例。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。补来源箭头与文字在宽窄屏的同态稿。B12 出现 404 后可进入未保存状态，故障路径另验。候选方案仍待确认。
