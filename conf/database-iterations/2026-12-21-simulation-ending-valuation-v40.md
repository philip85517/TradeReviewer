# 2026-12-21 模拟练习历史收盘估值（v40）

**状态：仅测试版本完成，部署版本同步、切换与一致性验收未执行。推送前必须按 `conf/DATABASE-POLICY.md` 完成该门禁。**

追加迁移 `40 historical-ending-candle-valuation`，不修改既有迁移校验值，也不回写 executions 或 daily_candles。新增严格表 `library_projection_valuation_dependencies`，保存未平仓练习的精确期末交易日、标的和结算币种；raw daily-candle 只有 close 或行情键变化才使精确依赖作用域置脏，high-only 与相同 close 不使其置脏。

规则由 2 升为 3。历史期末按标的、raw 模式和币种精确查找收盘价；无有限正值时保留 `missing-end-price`。date-only 来源按 evidence 的 `sourceTimezone` 还原日期，普通时间戳按市场时区计算。publish 在写锁内复查收盘值，并发变化时返回 stale。

迁移只创建表、索引、触发器并更新投影 head / dirty 版本，不删除原始业务数据；首次规则 3 投影会重建已有模拟作用域。部署前须对部署版本做 WAL-aware 可恢复备份，在独立副本迁移、重建投影并校验 integrity、foreign key、原始事实摘要、规则版本、依赖日期/币种、dirty 队列和重启读取。失败时使用迁移前备份恢复，禁止以测试库覆盖部署库。

## 2026-12-22 隔离预演

v38 部署库的 WAL 感知备份留作回退基准，仅在副本上顺序执行 v39 和 v40。原 38 项迁移校验值全部保留。v40 的 SHA-256 为 `617a942432a5c8af1afdb7ec3cc34ca18844be8738ee9c9c0b401105ac51998a`。迁移后两次打开均为规则 3，4 个范围待重建，Worker 发布并重开后为 0 个待重建，无错误。完整性通过，外键异常 0，原 50 张业务表的行数和内容摘要均一致。另用规则 2 的七组隔离样本验证缺价到补价、修订、删除和多币种跨页合计。详见[协调者核验](../../.scratch/post-pr47-steady-state-and-evolution-20261221/reports/07-integration.md)。

汇率只读已有 `fx.rates.snapshot.v1`，只应用于列表范围的混币合计。没有新增用户设置或改写历史成交。实际部署仍为 v38。推送前需重新备份并预演，停写后同步、切换兼容的 Web 和 Worker 并核验，确认一致后方可放行。任何失败都停止切换，保留现场并用迁移前一致备份和对应旧程序恢复。

### 2026-12-22 隔离复验

补足日期精度成交的来源时区及日期冲突校验。缺乏可靠交易日时维持未知，不生成推测的行情依赖。沿用 v40 与规则 3，未改迁移 SQL。部署仍为 v38。由原 v38 备份重演后，50 张原业务表逐表摘要一致，规则 3 重建完成，完整性和外键检查通过。样本副本重放 9 日行情移日和恢复，仅练习 A 重算，净额 4677 → 未知 → 4677。此前隔离候选需重新生成投影。详见[协调者复验](../../.scratch/post-pr47-steady-state-and-evolution-20261221/reports/06-07-coordinator.md)。[发布检查](../../.scratch/post-pr47-steady-state-and-evolution-20261221/reports/07s-db-check.json)仍为 BLOCKED，推送前仍需新备份预演、部署库同步、兼容程序切换和一致性验收。
