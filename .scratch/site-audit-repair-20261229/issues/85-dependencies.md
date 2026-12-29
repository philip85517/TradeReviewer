# 逐组解除有实际修改成本的循环依赖

ID: 85-dependencies
State: closed
Status: accepted
Assignee: coordinator
集成负责人: coordinator
Priority: P1

## Scope / Refs

按架构补充 D 节记录的五组依赖分别决定改动。先提取复盘校验错误与克隆、首页纯函数。读写编排单独评估。

[架构补充与原项映射](../ARCHITECTURE.md) · [实施矩阵](../DESIGN-COVERAGE.md)。共享文件由原任务负责人统筹，避免重复修改。

## Blocked by

None

## 验收标准与反例

- [x] 同口径复扫静态图，记录各组前后边及保留理由。动态导入单列，禁止仅靠改成动态加载消除统计。 [验收证据](../FINAL-ACCEPTANCE.md)
- [x] 旧复盘文档、错误类身份、undefined 克隆、首页分拆日和费用窗口均与基线一致。排序、金额精度、版本和发布标识不变。
- [x] 涉及仓储时核验目录快照和写入失败回滚，发布指针不前移。生产包可达性另验。没有收益证据的组保留现状。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。三组纯函数已拆分。继续保留两组事务依赖，尚未验证所有生产入口和注入失败回滚。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第四批复核

按[第四批矩阵](../DESIGN-COVERAGE.md)分工，见[证据与限制](../FOURTH-ACCEPTANCE.md)。

协调者 · 2026-12-29 UTC · 局部通过。三组纯函数依赖已拆，保留两组事务依赖。快照、故障注入、发布指针、恢复与生产入口复核通过。 [本批结果](../FOURTH-ACCEPTANCE.md)
