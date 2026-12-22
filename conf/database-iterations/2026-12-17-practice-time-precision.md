# 模拟练习成交时间精度 · SQLite v34

> **2026-12-21 本机部署复核**　切换前的停写备份已是 v34。核对原迁移记录与当前 v38 的前 34 条一致。此次未重跑 v34，也未在部署库重新导入时间精度样本。见[切换与验收记录](2026-12-21-release.md)。下文保留原始记录，状态和发布限制以当时为准。

2026-12-17，待部署验收。**本分支包含数据库迭代，提交远端前须完成部署版本数据库同步、版本切换和一致性验收。** 按[数据库管理约定](../DATABASE-POLICY.md)和[迭代清单](README.md)执行。测试版本通过不能证明部署版本已同步。

## 范围和兼容性

- 按[来源精度规则](../../docs/specs/2026-09-07-tradingview-simulated-trade-import.md#L53)，[练习构建](../../app/lib/library-read-model/business-practice-builder.ts)只在对应成交的 `source.timePrecision` 为 `date-only` 时写入可选的 `true` 标志。练习摘要 `library_projection_practices.model_json` 中的 `row.historicalFromDateOnly`、`row.historicalToDateOnly` 分别取首末记录。配对 `library_projection_pairs.pair_json` 中的 `openedAtDateOnly`、`closedAtDateOnly` 分别取进出场记录。精度缺失、未知或精确到秒时省略标志。原时间戳仍用于排序、身份及回放逐笔核对。练习日、导入时间和费用规则不变。
- [v34 迁移](../../db/sqlite-schema.ts) `invalidate-library-practice-time-precision` 追加于 v33，SQL SHA-256 为 `1d71198489205bb2faa5055b6d1f8a4b28402749f2641568c1583318bab87174`。保留 v1–33。无 DDL，迁移记录写入 `schema_migrations`。只更新 `library_projection_versions` 中与至少一条有效 JSON 且明确仅日期的模拟成交匹配的既有范围，按运行 ID、JSON 编码账户和标的精确匹配。每个匹配范围版本加一并置为待更新，阻止旧计算任务发布。无匹配则无需重算。不改写 `executions`、`import_batches` 或原始文件。
- 按现有发布流程重建待更新练习、配对及 `library_projection_head` 快照。更新时读取端提示重试，完成后旧快照过期。旧版回放严格比较配对 JSON，旧后台也可能重新发布缺少精度的结果。禁止新旧读写进程混用。若部署端仍需旧程序运行，须停止切换及推送，先明确兼容的切换顺序。

## 演练、切换及恢复

1. 核实部署目标路径、身份、当前版本和 Web、后台进程。按 SQLite 在线备份方式保留含 WAL 的现有部署库及匹配的程序和配置。在最新备份生成的独立副本上演练，核查历史迁移校验值、目标范围数、原始成交和批次摘要、配对标识、数量、净额及待更新状态。
2. 验证失效重算、旧快照拒读、真实午夜与仅日期显示、回放、重启及重复初始化。检查完整性、外键和耗时。失败停止，保留证据。实际切换前停写，复核部署目标和期间新增数据，重新备份。仅执行已演练的迁移，不用测试库覆盖部署库。
3. 切换后确认 Web 与后台使用同一部署目标，重新核对上述结果及读取链。若失败，保持停写，恢复备份和匹配程序、配置，核验一致性后再开放。不得仅删除迁移记录。最终推送前绑定候选提交、脚本校验值、备份、演练、切换及实际一致性证据。

## 隔离小样

[升级测试](../../app/lib/library-read-model/business-projection-read-port.test.ts)在 v33 四个模拟范围中注入版本记录写入故障，验证事务回滚，重试仅命中一个范围，重算后第 2 页第 7 对仍为 99.40，原始成交不变，重复初始化没有再次失效。[回放测试](../../app/lib/library-read-model/pair-replay-server.test.ts)核对原始时间戳及交易日。[详情测试](../../app/components/simulation-library/practice-detail.test.tsx)核对可见日期、标题和机器可读日期。此次验证限隔离夹具，部署库演练、实际切换和验收尚待记录。
