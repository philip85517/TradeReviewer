# 路由和地址状态是否需要迁移

ID: 18-navigation
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

保留现有入口并分离内部状态，还是迁移到独立路径？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · UX-P1-3 地址与地标、ARCH-P0-2 模块边界。仅复核与决策，不实施变更。

## Blocked by

- [发布耗时、日志和构建产物能证明哪些根因](02-release.md)
- [现行界面契约和数据请求能支持哪些原始判断](03-surface.md)

## 验收标准与反例

- [ ] 核准旧地址、分享、历史返回、草稿保护及单个可见主地标。
- [ ] 保留真实用户答复及反例。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。候选方案仍待确认。
