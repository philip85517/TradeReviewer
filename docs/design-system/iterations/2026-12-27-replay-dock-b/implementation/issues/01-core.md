# P0/P1a 最小真实图、回放和工作图
State: closed
Status: accepted
Assignee: main
集成负责人 main
Blocked by: 无

## Scope / What to build

recall-workspace、use-recall-playback、use-recall-working-graph、replay-chart 的状态联动，隔离库验收。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 C04 C08 C09 C10 R01 R02 R03 R04 G06。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [x] [原始证据](../../../../../../.data/b-impl/baseline) 实现最小范围后走真入口，按矩阵检查动作、预期及失败边界。不得跳转或提前揭示。
- [x] [原始证据](../../../../../../.data/b-impl/baseline) 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [x] [原始证据](../../../../../../.data/b-impl/baseline) 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 验收证据

待执行。报告追加本票。整页证据由 main 汇总至 [最终验收](../ACCEPTANCE.md)。

main 先验最小真实旅程，2026-12-27。Chrome 1440×900 DPR1，FB 交易库首个回合日线，初始 04-14 收83.52，下一根收82.71，04-15 买入15股，回退收回标记，再播放停同一笔。下一决策 05-13 12:18 卖15，最后完整柱 05-12 收77.46，T 写「B首条旅程 · 退出依据」，退一根文字与卖出均隐藏，重新定位，返回库重入后画布文字恢复。实看 initial、first、earlier、readback.png，核对事件与 JSON。通过仅指可复用的底层回放与持久化链路。与 B 参考仍存在按钮移动、文案及控件差异，02–08 继续，最终版本须独立重验。
