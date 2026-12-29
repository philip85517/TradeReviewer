# 限制通用读取附带的总结数据

ID: 82-storage-boundary
State: closed
Status: accepted
Assignee: log
集成负责人: coordinator
Priority: P0

## Scope / Refs

与[分析](04-analysis.md)和[数据页](03-data.md)合并核验。按消费者列出必要设置键，从查询入口限制字段。单独保护备份、迁移及授权完整导出。

[架构补充与原项映射](../ARCHITECTURE.md) · [实施矩阵](../DESIGN-COVERAGE.md)。共享文件由原任务负责人统筹，避免重复修改。

## Blocked by

None

## 验收标准与反例

- [x] 在隔离库为两账户、两期间写入不同合成标记。检查普通设置、启动、索引命中与回退、目录和单标的 HTTP 返回体，均无总结正文。
- [x] 专用读取只返回目标。图表、汇率、资金等设置不缺失，备份恢复后正文完整。核对同一版本快照。
- [x] 记录实际查询范围、解析前字节数和响应样本。组件隐藏字段不算通过。保留拆库的原进入条件。 [验收证据](../FINAL-ACCEPTANCE.md)

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。三个范围和备份复读通过。待强制比较索引就绪和过期回退路径。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

第二批按[矩阵](../DESIGN-COVERAGE.md)分工。由协调者负责整体验收，保留首批未验记录。

## 第二批复核

协调者 · 2026-12-29 UTC · 局部通过。五份正文隔离，索引命中和修订失效回退均未混入普通读取。专用接口、备份复读和一致性核验通过。 [独立证据与边界](../SECOND-ACCEPTANCE.md)
