# 按真实控件冲突收敛重复组件与全局样式

ID: 86-ui-system
State: closed
Status: accepted
Assignee: coordinator
集成负责人: coordinator
Priority: P1

## Scope / Refs

复用[图表](06-chart.md)和[排序](02-order.md)的交互证据。对比导航、排序、首页和图表的焦点、尺寸、字体及状态规则，再决定共享边界。

[架构补充与原项映射](../ARCHITECTURE.md) · [实施矩阵](../DESIGN-COVERAGE.md)。共享文件由原任务负责人统筹，避免重复修改。

## Blocked by

None

## 验收标准与反例

- [x] 记录冲突控件、命中选择器与计算样式。无冲突时记录保留理由，禁止批量清除 !important 或减少动效规则。
- [x] 在 390、749、断点两侧和桌面同态对照，覆盖长标签、空态、极值和密集点。核验边缘点、点击热区和焦点返回。
- [x] 按版本保存控件表和独立视觉结论。鼠标、键盘、模拟触摸与物理触摸分别记录，缺项明确标未验。 [验收证据](../FINAL-ACCEPTANCE.md)

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。补极值、全部 CSS 冲突记录和实体触摸。动态断点图点保焦及窄屏局部横滚已验。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第四批复核

按[第四批矩阵](../DESIGN-COVERAGE.md)分工，见[证据与限制](../FOURTH-ACCEPTANCE.md)。

协调者 · 2026-12-29 UTC · 局部通过。记录持仓标题与列跳转的命中规则，复验相关断点、极值、焦点和窄屏提示。无全局清理。实体触摸和读屏仍未验。 [本批结果](../FOURTH-ACCEPTANCE.md)
