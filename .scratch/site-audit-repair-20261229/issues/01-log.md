# 限制发布日志与进程消息

ID: 01-log
State: closed
Status: accepted
Assignee: log
集成负责人: coordinator

## Scope / Refs

scripts/home-worker.mjs 及其新增的日志工具和专用测试，保持运行时打包兼容。轮转后续单独核对。 [元素与路径](../DESIGN-COVERAGE.md)对应 log 行，[规格与反例](../../site-audit-wayfinder-20261229/UX-REPAIR.md)。仅写授权文件与 reports/log.md。子任务不得再派发、改库、发布、改依赖、启停外部服务或执行全仓测试。

## Blocked by

None

## 验收标准与反例

- [x] 复用已有针对性测试，按矩阵核对最小样本和反例。记录差异与未验项，不做压测。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 协调者复查最终实际路径，界面项含局部控件登记、返回、刷新与独立视觉验收，日志不适用界面。 [验收证据](../FINAL-ACCEPTANCE.md)

## 本轮集成复核

协调者 · v6 · PASS。接受 IPC 与单行日志限制。轮转重开和 24 小时增长量另在 87 跟踪。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)
