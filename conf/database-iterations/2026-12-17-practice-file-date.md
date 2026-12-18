# TradingView 模拟练习的文件名日期

2026-12-17，导入校验与练习读取的业务口径变更，待部署验收。沿用 [SQLite v33](../../db/sqlite-schema.ts) 和现有模拟投影格式，无新增 SQL、结构变更或历史回填。此前的[配对兼容迁移](2026-12-16-practice-pairs.md)仍按原计划执行。

[模拟 CSV 解析](../../app/lib/import/tradingview-simulation.ts)和[练习构建](../../app/lib/library-read-model/business-practice-builder.ts)共用[文件名日期规则](../../app/lib/trades/practice-file-date.ts)。文件名只允许一个有效的 YYYYMMDD 或 YYYY-MM-DD 日期片段，重复同一天也拒绝。导入失败需修改文件名后重试。练习日统一为 YYYY-MM-DD，批次仍按原文件名和练习标识匹配，不替换历史成交时间、来源凭证或导入时间。

- 受影响的事实来源为 executions 中模拟成交的来源文件名及 import_batches 中的对应批次。保留原交易、历史文件名、配对身份和批次。旧版无法从仅含紧凑日期的文件名成功构建练习，本次使这部分待更新记录可通过正常流程构建。
- 已发布缓存须单独复核。旧规则只数带横线的日期，可能已发布同时包含紧凑日期与带横线日期的记录。部署演练和切换前应对所有模拟来源重新校验，检查历史坏文件名、无效证据和批次匹配，并将按原始成交重算的练习与 library_projection_practices、library_projection_pairs 对照。检查 library_projection_versions、library_projection_head 的待更新与错误状态，不能只看已缓存页面。发现坏数据、投影不一致或未完成更新时停止切换并记录原因。不得丢弃问题记录或自动修改来源。
- 按[数据库政策](../DATABASE-POLICY.md)保留最新含 WAL 的一致性备份、匹配的程序和配置。先以独立副本演练，再按授权停写、复核目标身份和数据变化、迁移与切换。核对前后源记录、练习日、配对数、费用、净额、批次和重启读取。失败时继续停写，恢复备份及匹配程序和配置，复核一致性。旧程序不能可靠读取紧凑日期的练习，不能直接让它接管新写入。

**提交远端前须完成部署版本数据库同步、版本切换和一致性验收。** 正式安装、切换、备份恢复及部署目标核验均待完成。
