# 同名账户跨页识别

ID: 07-identity
State: closed
Status: accepted
Assignee: log
集成负责人: coordinator

## Scope / Refs

账户稳定标记与跨页展示，分步核验。 [元素与路径](../DESIGN-COVERAGE.md)对应 identity 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/identity.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。补同名第四户、改名后在真实页面逐户选择与返回。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第三批复现

ID-H1 与 ID-H2 在 1440 的可用 122px 内显示约 148px 的同名账户，390 仅能容纳 98px。见[矩阵](../DESIGN-COVERAGE.md)。log 仅修改矩阵指定文件及 reports/identity.md，保持全称、ID 与既有空间。协调者负责集成和最终核验。

## 第三批限定验收

协调者 · 四同名户、改名、跨页切换与详情按原 ID 核对通过。 [证据和未验边界](../THIRD-ACCEPTANCE.md)
