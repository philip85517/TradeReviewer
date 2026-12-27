# 变更确认后返回焦点

State: closed
Status: accepted
Assignee: record_b
Blocked by: none

见 [覆盖范围](../DESIGN-COVERAGE.md) P2 F07/F08 追加。确认触发器消失后使键盘保有有效操作。故障和成功重试、主动编辑不抢焦、弹层关闭分别验证，主控验收。

### 第二期主控复验

集成负责人 main。
- [x] 主控在隔离库确认操作后连续两次 503，重试按钮保持焦点。Enter 成功焦点回复盘工具，并复核返回、刷新及数据库差异。实际读屏验证仍归 F08。

[分项状态](../DESIGN-COVERAGE.md) · [操作、反例、恢复与验收版本](../ACCEPTANCE.md)。只验收本票范围，整页另验。
