# P6 真实旅程与独立视觉复核
State: open
Status: acceptance-failed
Assignee: main
集成负责人 main
Blocked by: 01–07

## Scope / What to build

仅验收，独立 visual 直接读图，main 负责功能持久化和集成。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 N01 N02 N03 N04 N05 N06 N07 N08 N09 N10 C01 C02 C03 C04 C05 C06 C07 C08 C09 C10 C11 C12 D01 D02 D03 D04 D05 D06 D07 D08 D09 R01 R02 R03 R04 R05 R06 R07 R08 R09 R10 G01 G02 G03 G04 G05 G06 P01 P02 P03 P04 P05 P06 P07 P08 P09 P10 P11 P12 E01 E02 E03 E04 E05 E06 E07 E08 E09 E10 E11 S01 S02 S03 S04 S05 S06 S07 S08 S09 X01 X02 X03 X04 X05 F01 F02 F03 F04 F05 F06 F07 F08。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [ ] 实现最小范围后走真入口，按矩阵检查动作、预期及失败边界。不得跳转或提前揭示。
- [ ] 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [ ] 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 验收证据

已接入并分项检查，未覆盖的子场景继续开放，详见[本版取证](../DESIGN-COVERAGE.md)。整页证据由 main 汇总至 [最终验收](../ACCEPTANCE.md)。

## 过程独立审图（不替代最终验收）
visual_b 负责全页成对审图，按 DESIGN-COVERAGE.md 每组映射及正式 B 规格，全页和状态文件取 .data/b-impl/{cyclesB,cyclesDpr2,limits,dock,nav,forms}。反馈写入 visual.md，禁止改产品。尚缺的状态明确标未验证，后续补验。

### 第四期主控复验

[逐行样本及原图](../DESIGN-COVERAGE.md) · [实施及剩余条件](../ACCEPTANCE.md#第四期最终复查)。整页仍待人测与实机验收。

### 第六期主控复验

[功能与时序](../p6.md) · [非实现者审图](../p6-visual.md)。D01 取消已修复，27 的绘图显示性能仍为 FAIL。26 的真实目录授权、F08 真实读屏和 10 位参与者的 Q3、Q4 仍为 NOT VERIFIED。
