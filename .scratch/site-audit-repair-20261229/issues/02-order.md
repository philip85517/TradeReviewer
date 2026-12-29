# 区分逐笔与队列顺序并统一指标表达

ID: 02-order
State: closed
Status: accepted
Assignee: order
集成负责人: coordinator

## Scope / Refs

app/components/library/ 下排序、统计、样式与对应测试，不动账户及共享状态层，依赖另报。 [元素与路径](../DESIGN-COVERAGE.md)对应 order 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/order.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。逐笔方向和队列独立通过。补同刻跨页和复盘返回后的完整列表状态。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第二批复核

协调者 · 2026-12-29 UTC · 开放。两页勾选、回合顺序、成交与回合各自页码、回焦和滚动已验证。同刻跨页的特定反例仍待查。 [独立证据与边界](../SECOND-ACCEPTANCE.md)

## 第三批限定验收

协调者 · 同刻升降序跨页、回页和刷新与原始成交顺序一致。 [证据和未验边界](../THIRD-ACCEPTANCE.md)
