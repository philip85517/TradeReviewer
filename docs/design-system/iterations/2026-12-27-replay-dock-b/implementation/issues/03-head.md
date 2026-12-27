# P1b/P2 核名、顶栏与事实行
State: open
Status: implemented-awaiting-main-review
Assignee: head
集成负责人 main
Blocked by: 01-core

## Scope / What to build

仅 recall-header.tsx、chart-toolbar.tsx、instrument-search-popover.tsx、新增 recall-b-header.css，保留 props 和原入口，事实行由 main 在 workspace 接入。限定复盘 B，禁止改其他任务文件、使用真实库、远推或派生子代理。共用组件保留其他调用路径。

## Refs

[版本及逐行要求](../DESIGN-COVERAGE.md) · [设计](../../README.md) · [状态](../../STATE.md) · [门槛](../../ACCEPTANCE.md)。原图相对正式设计 reference/。逐项 N01 N02 N03 N04 N05 N06 N07 N09 N10 C01 C02 C07 C10 C11 C12 E01 F03。按矩阵逐行读取图和对应源码。沿用原流程，授权差异仅设计中明确的产品适配。

## 验收标准与反例

- [ ] 实现最小范围后走真入口，按矩阵检查动作、预期及失败边界。不得跳转或提前揭示。
- [ ] 比对同状态图与尺寸，写入经隔离库重进重载，先小样本后扩大。无写入说明理由。
- [ ] 留功能、数据、视觉三组证据及未验项，main 独立验收，visual 复核。未覆盖不标通过。

## 验收证据

已接入并分项检查，未覆盖的子场景继续开放，详见[本版取证](../DESIGN-COVERAGE.md)。整页证据由 main 汇总至 [最终验收](../ACCEPTANCE.md)。

### 第四期主控复验

[逐行样本及原图](../DESIGN-COVERAGE.md) · [实施及剩余条件](../ACCEPTANCE.md#第四期最终复查)。整页仍待人测与实机验收。
