# 哪些 OCR 和样式资源值得从首屏移出

ID: 17-delivery
Labels: wayfinder:grilling
Parent: [全站审计复核与修复路线](00-map.md)
Mode: HITL
State: open
Status: ready-for-agent
Assignee: unassigned
集成负责人: coordinator
Resolution comment: pending

## Question

按实际传输量、运行依赖和回退成本，哪些资源应继续保留？

## Scope / Refs

[范围与证据矩阵](../DESIGN-COVERAGE.md) · PERF-P1-2 OCR 资源、ARCH-P1-1 原型暴露、ARCH-P1-2 样式边界。仅复核与决策，不实施变更。

## Blocked by

- [发布耗时、日志和构建产物能证明哪些根因](02-release.md)

## 验收标准与反例

- [ ] 核对截图导入兼容矩阵、按需加载和压缩回退，区分备份保留与下载预算。
- [ ] 保留真实用户答复及反例。 在独立 Resolution 链接证据，关闭仅限本题。

## 复核输入

[候选方案、判据与反例](../README.md) · [浏览器记录](../BROWSER.md)。候选方案仍待确认。
