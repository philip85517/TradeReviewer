# 明确跨页选择、恢复与草稿的归属

ID: 84-state-ownership
State: closed
Status: accepted
Assignee: coordinator
集成负责人: coordinator
Priority: P0

## Scope / Refs

接续[分析](04-analysis.md)、[排序](02-order.md)与[数据页](03-data.md)在制工作。为每类状态指定唯一来源，记录合法深链、会话和默认值的解析顺序。

[架构补充与原项映射](../ARCHITECTURE.md) · [实施矩阵](../DESIGN-COVERAGE.md)。共享文件由原任务负责人统筹，避免重复修改。

## Blocked by

None

## 验收标准与反例

- [x] 旧 fillOrder 链接、翻页、回退及刷新保持约定行为。成交顺序不能改变复盘队列。
- [x] 切账户、市场、实盘与模拟运行，验证无候选、失效选择、禁用存储和损坏会话。不得静默切换到无关账户。
- [x] 核对页面标题、请求键、数据目标、草稿和返回位置。留存切换前后截图、请求及隔离库重读证据，特别覆盖全量任务与单户筛选并存。

## 本轮集成复核

协调者 · v6 · NOT VERIFIED。数据页内切换保持选择，刷新重置页签。补旧链接回退和全量任务与单户并存状态。 [对应控件、证据与边界](../FINAL-ACCEPTANCE.md)

## 第二批复核

协调者 · 2026-12-29 UTC · 开放。补验跨页恢复、晚到响应和日期边界。保留数据页刷新策略与后台任务边界。 [独立证据与边界](../SECOND-ACCEPTANCE.md)

## 第四批复核

按[第四批矩阵](../DESIGN-COVERAGE.md)分工，见[证据与限制](../FOURTH-ACCEPTANCE.md)。

协调者 · 2026-12-29 UTC · 局部通过。旧逐笔链接与回退、单户筛选与全量任务、无效日期、草稿拒读、配额耗尽、禁用存储和保存重载已核验。保留数据页整页刷新回行情的行为。 [本批结果](../FOURTH-ACCEPTANCE.md)
