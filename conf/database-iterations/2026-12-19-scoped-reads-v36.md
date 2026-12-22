# 局部查询与首页缓存 v36

> **2026-12-21 本机部署复核**　已完成本机部署同步。迁移校验和与结构摘要相符，原始事实和设置保留。实盘目录、首页发布和重启读取通过。见[切换与验收记录](2026-12-21-release.md)。下文保留原始记录，状态和发布限制以当时为准。

2026-12-19，基线 83d620a337b9f12ac6e38febdd2cffef556074b0，协调者判定 release-required。尚未推送，部署版本尚未迁移、切换或验收。

## 对象和范围

迁移 index-scoped-executions-and-review-lookups 在 executions 上增加账户、标的、时间、ID 复合索引及非空批次索引，另增加 tag_suggestions 回合索引和 market_data_jobs 标的索引。索引覆盖现有行及未来写入，不回填原始交易、批次或复盘。

实施中增加独立的 home_validation_revision 表及 18 个 AFTER 触发器。home_full_release、home_full_module、home_release、home_release_scope、home_trade_set、home_holding_trade 任一行的增删改均推进同一个事务内计数。既有首页发布时间不变，初始计数为零。新建库提前创建前两张已有引导表以便装触发器。该水位只用于决定能否复用完整校验结果，未改写原有模块。变更后须重启使用旧连接的 Web 及 Worker。

## 独立预演

本次 db/sqlite-schema.ts 的 SHA256 为 dea5047d1317dd426049b6265cb24c11b5cc3ef87470210fce5675e646d262ad。对实际部署库只读打开，通过 Node SQLite 在线备份合并 WAL 至独立临时库。副本 v34 经 v35、v36，构建投影及迁移合计 1460.9 ms。前后 executions 1931、instruments 239、import_batches 224，按 id 排序逐行 JSON 聚合 SHA256 均为 75f8302fa17d7d180d0dab75408aeba9ab249009e661af2d2db1fe06b8da9f31。integrity_check 为 ok，foreign_key_check 无返回行，投影 dirty=0，4 个练习和 41 个配对。部署库和维护测试库主文件与 WAL 前后签名一致，副本已清理。

## 实际发布前

重新对最终版本生成变更声明。按[数据库政策](../DATABASE-POLICY.md)对最新部署库做带 WAL 的独立可恢复备份，验证备份可以恢复后预演最终迁移，核对上述摘要、索引、水位、首页完整校验、投影及现网代码兼容性。部署库同步、版本切换及一致性验收全部完成后才允许推送。失败时停止发布，保留问题副本，停写后恢复已验证的同版本部署备份和匹配代码，重启复查。禁止用测试库整库覆盖。
