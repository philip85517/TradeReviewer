# 固定数据页签与筛选作用范围

ID: 03-data
State: closed
Status: accepted
Assignee: data
集成负责人: coordinator

## Scope / Refs

app/components/data-management/ 内的数据管理页组件、样式与对应测试。 [元素与路径](../DESIGN-COVERAGE.md)对应 data 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/data.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。 [验收证据](../FINAL-ACCEPTANCE.md)

## 本轮集成复核

协调者 · v6 · PASS。限定四页签、同宽几何、单户切换与全量范围说明通过。整页刷新仍回默认行情页，保留为 84 的状态边界。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)
