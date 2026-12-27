# 绘图与坐标轴边界

State: closed
Status: accepted
Assignee: visual_b
Blocked by: none

见 [覆盖范围](../DESIGN-COVERAGE.md) P2 追加。真实主图外点击可生成水平线。复核价格轴、日期轴、起点和释放、原有对象拖出、取消、正常操作与重开。不得修改存储格式。主控独立复验。

### 第二期主控复验

集成负责人 main。
- [x] 修正绘制起点和终点出界，主控复测两档真实图的轴区误触、越界回滚、正常落点和撤销。隔离库关闭重开文字和线条可见。其他工具的逐项拖动留在 D02。

[分项状态](../DESIGN-COVERAGE.md) · [操作、反例、恢复与验收版本](../ACCEPTANCE.md)。只验收本票范围，整页另验。
