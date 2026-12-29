# 策略目录排序文案

ID: 09-strategy
State: closed
Status: accepted
Assignee: data
集成负责人: coordinator

## Scope / Refs

策略目录排序文案，分步核验。 [元素与路径](../DESIGN-COVERAGE.md)对应 strategy 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/strategy.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。

## 本轮集成复核

协调者 · v6 · 设计差异待处理。既有三种固定方向已用文字标清，策略包手动顺序保留。矩阵的同键反向未实现，真实多页另验。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

第二批按[矩阵](../DESIGN-COVERAGE.md)分工。由协调者负责整体验收，保留首批未验记录。

## 第二批复核

协调者 · 2026-12-29 UTC · 开放。已补三个反向选项，六条记录两页往返、键盘翻页和重置通过。无头浏览器方向键未切换原生下拉值。 [独立证据与边界](../SECOND-ACCEPTANCE.md)

## 第三批限定验收

协调者 · 六个方向选项经键盘首字选择通过，原生无头方向键限制仍保留。 [证据和未验边界](../THIRD-ACCEPTANCE.md)
