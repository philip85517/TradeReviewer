# 月结单批次作用域索引 v39

本迭代对应 `POST-PR47-20261221-04`。2026-12-21 实施于独立 worktree 测试库；未触碰部署版本数据库，也未替换 `.data/tradereview-test.sqlite`。按数据库政策，远端推送前必须重新对部署版本做 WAL-aware 可恢复备份、在副本演练 v39、迁移实际部署目标并完成一致性验收；本地单测和基准不能替代该同步门槛。

## 变更对象

- `import_batch_scopes`：每批一条 `account_id IS NULL` 的批次行，保存 `has_monthly`；月结单顶层账户、positions、events、zeroStockEvidence 及同 ID revision request 的账户以 `(batch_id, account_id)` 去重保存。
- `import_batch_scope_accounts`：迁移内派生视图，供批次/修订 INSERT、UPDATE、DELETE 触发器复用；不复制 `source_fingerprint`，查询直接使用既有 `import_batches(source_fingerprint UNIQUE)`。
- `import_batch_scopes_monthly`、`import_batch_scopes_account`：分别服务 `has_monthly=1` 和账户点查。
- 原始 `import_batches`、`trade_revisions`、`executions` 列与 JSON 不改写；该表是可重建派生索引。

## 回填、同步和恢复

迁移从现存批次和修订一次性回填。批次 INSERT/UPDATE/DELETE 及修订 INSERT/UPDATE/DELETE 均在同一事务中重建受影响批次的账户行；空月结单即使没有账户仍保留 `has_monthly=1` 批次行。修订可独立存在，索引不对修订表声明外键；只有与批次同 ID 时才建立修订账户归属。`INSERT OR REPLACE` 路径在批次 AFTER INSERT 触发器中显式先删旧派生行，处理同 ID 替换。若唯一文件指纹相同但批次 ID 变化，旧记录的删除触发器可能不执行。派生行通过 `batch_id REFERENCES import_batches(id) ON DELETE CASCADE` 清除，完整的 `(batch_id, account_id)` 索引同时覆盖账户与空账户标志。应用写连接开启外键。

本迭代若需发布，必须保留部署库原文件、WAL/SHM 和恢复备份，先在恢复副本验证迁移、`integrity_check`、`foreign_key_check`、原始事实摘要和新索引重建，再切换部署版本；失败即停止推送并按政策恢复，不得以测试库整库覆盖部署库。

## 复核状态

- 定向作用域与缓存测试：32/32 通过。
- 触发器样本：批次替换、空月、账户去重、修订插入/换键/删除通过。
- 该迭代不含 UI 变更，UI 控件审计为 `NOT APPLICABLE`（理由：仅 SQLite 派生索引、查询服务和服务器缓存）。


## 交叉复核

未发布的 v39 候选在同指纹换 ID 时曾残留两行，补充级联删除后用全新 v38 在线备份重新预演。隔离样本的 224 个批次回填 431 行，50 张原始表摘要一致，完整性、外键、冲突回滚与二次打开通过。新 v39 校验值为 `eedb3b258c1665671f0a85202ff58d4e7ccf1ba40ebe2e0c448ba72632fd7801`。此前的 v39 实验副本仅留作记录，不能直接交给新构建启动。实际部署仍是 v38，远端推送前必须按政策重新预演、同步、切换并验收一致性。
