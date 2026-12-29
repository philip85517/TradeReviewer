# 分析散点与可读数据

ID: 06-chart
State: closed
Status: accepted
Assignee: order
集成负责人: coordinator

## Scope / Refs

收益点图密集数据、赔率图和表格，分步核验。 [元素与路径](../DESIGN-COVERAGE.md)对应 chart 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/chart.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。v5 视觉 FAIL 已由 v6 复核通过。补极值端点及等价表数值逐一核对。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第二批复核

协调者 · 2026-12-29 UTC · 开放。7 种宽度下总体图坐标与等价表一致，保留分组逐项与极值样本待验。 [独立证据与边界](../SECOND-ACCEPTANCE.md)

第三批分组标签与极值，order 限定 [C-GROUP](../DESIGN-COVERAGE.md) 两处标签、既有测试和 reports/chart.md。协调者负责最终浏览器复验。

## 第三批限定验收

协调者 · 分组图表和极值通过。赔率缺失不绘点，87.91 边界点模拟触摸往返并回焦。 [证据和未验边界](../THIRD-ACCEPTANCE.md)
