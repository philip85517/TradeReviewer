# 持仓槽与口径入口

ID: 10-home
State: closed
Status: accepted
Assignee: order
集成负责人: coordinator

## Scope / Refs

持仓槽与口径入口，分步核验。 [元素与路径](../DESIGN-COVERAGE.md)对应 home 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/home.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。实测空列表高度不变。补超一页持仓的真实往返及焦点。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第二批复核

协调者 · 2026-12-29 UTC · 开放。已修正持仓读取失败提示并验证两次失败后恢复。超一页真实持仓的翻页与焦点仍待核验。 [独立证据与边界](../SECOND-ACCEPTANCE.md)

## 第三批持续核对

ID-H3、ID-H4 使用隔离副本，新增 5 笔合成买入后共 11 行。两宽布局高度稳定，但同名截断和翻页焦点丢失。由协调者限定修复，见[矩阵](../DESIGN-COVERAGE.md)。

v13 [独立复核](../reports/third-visual.md) 判定窄屏首屏操作不可发现。协调者修复 ID-H5，补横向全旅程。

## 第三批限定验收

协调者 · 持仓两页、末页焦点、11 宽度及模拟触摸复盘往返通过。窄屏保留局部横滚。 [证据和未验边界](../THIRD-ACCEPTANCE.md)
