# 2026-12-19 行情失效与首页日志回收 v37

**仅副本预演通过。推送前必须完成部署版本数据库同步、切换及一致性验收。**

## 变更范围

追加迁移 `37 guard-quote-and-candle-invalidation-triggers`，保持历史迁移不变。db/sqlite-schema.ts 的 SHA256 为 `956709dfcc048e7ade0624f7be3c099d2511a236071c5422b2dfbf3a73b910b6`。重建 daily_candles、coverage、interval_coverage、instruments 对 live_index_holding_quote 的 12 个失效触发器，缓存不存在时跳过删除。相同日线 UPDATE 保留行情缓存；fetched_at 改变会影响展示并使之失效。首页只记录影响计算的原始日线变化，不因单独抓取时间更新而追加事件。

应用维护事务在首次发布后且无刷新租约时，按当前首页和保留发布的最小安全序号分批清理 home_source_change，每批至多 5,000 行。清空后通过 SQLite 自增水位保留来源进度。该清理会删除过期派生日志，回退须保留清理前备份。无原始成交、复盘、汇率或设置回填。

## 预演与发布限制

在显式隔离路径对部署版本做包含 WAL 的只读在线备份。副本从 v34 顺序升级到 v37，使用本轮构建的 Worker 重建投影，前后 executions 1,931、instruments 239、import_batches 224，按 id 排序的事实摘要均为 `75f8302fa17d7d180d0dab75408aeba9ab249009e661af2d2db1fe06b8da9f31`。完整性检查 ok，外键无异常，4 个练习、41 个配对、238 个明细，dirty 和待处理任务均为 0。部署主文件和 WAL 签名未变化，维护测试库原先不存在，结束时仍不存在。预演副本已清理。

推送前依照[发布政策](../DATABASE-POLICY.md)记录当时目标、兼容版本、WAL 一致备份及恢复路径，基于新的备份再演练。停写并停旧 Worker，迁移实际目标，切换兼容的 Web 和 Worker，核对版本、触发器、原始事实、投影、幂等重刷、单条修正及租约保护。失败则保持停写，用本次备份与匹配旧代码恢复，复验后再恢复服务。不得用测试库覆盖部署库。当前尚未执行正式切换，推送阻断。
