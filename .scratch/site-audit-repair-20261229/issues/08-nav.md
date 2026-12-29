# 统一窄屏主导航

ID: 08-nav
State: closed
Status: accepted
Assignee: log
集成负责人: coordinator

## Scope / Refs

统一窄屏主导航，分步核验。 [元素与路径](../DESIGN-COVERAGE.md)对应 nav 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/nav.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。 [验收证据](../FINAL-ACCEPTANCE.md)

## 本轮集成复核

协调者 · v6 · PASS。三页导航入口、开合、回焦、跨页和刷新后后退通过。实体设备与全链接普查不在此局部接受范围。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)
