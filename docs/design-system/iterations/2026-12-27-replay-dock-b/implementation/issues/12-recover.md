# 更新失败与无行情恢复

State: closed
Status: accepted
Assignee: main
Blocked by: none

见 [覆盖范围](../DESIGN-COVERAGE.md) P2 S04/C03。更新失败退出编辑、0 根误报回放结束需修复。主控独立检查失败、恢复、刷新、时间与归属。

### 第二期主控复验

集成负责人 main。
- [x] 更新候选隔离，实测 503 保留编辑，重试刷新可见，409 可取消，返回工作图的观察点及密度一致。无行情错误和拒绝状态分别核验，实行情恢复可继续。

[分项状态](../DESIGN-COVERAGE.md) · [操作、反例、恢复与验收版本](../ACCEPTANCE.md)。只验收本票范围，整页另验。
