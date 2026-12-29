# 复盘来源与异常草稿保护

ID: 05-recall
State: closed
Status: accepted
Assignee: data
集成负责人: coordinator

## Scope / Refs

复盘来源按钮与文档读取异常保护，分步核验。 [元素与路径](../DESIGN-COVERAGE.md)对应 recall 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/recall.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。三种离开动作通过。补直达无来源、两端真实冲突及列表选择和滚动恢复。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第二批复核

协调者 · 2026-12-29 UTC · 开放。已验证双窗口真实冲突、返回与滚动恢复。无来源队列地址进入列表，未独立构造无来源的复盘。 [独立证据与边界](../SECOND-ACCEPTANCE.md)

## 第三批限定验收

协调者 · 正式入口、来源返回和冲突保护通过。无来源复盘无独立路由，保留未来深链约束。 [证据和未验边界](../THIRD-ACCEPTANCE.md)
