# 部署库页、数据职责与账户目录复核

**先保留账户身份、数据耐久和变更事件。** 空闲页和大字段属实，但实测未支持原方案的目标尺寸、写锁时长和吞吐承诺。目录重名可以复现，当前首页已做二次消歧。此处只验证目录、函数和持久化实现，页面可见性由浏览器证据另判。

## 样本与边界

2026-12-29 13:24:51 UTC 起，版本 `5cf4baf80f`，部署目标取自 [runtime.json](../../../conf/runtime.json)，Node 26.0.0 / SQLite 3.53.0，迁移最高 47。用 `./scripts/native-node.sh` 调用 `new DatabaseSync(databasePath,{readOnly:true})`，每批在 BEGIN 只读事务中聚合，finally 关闭。没有复制、写入、维护或压测。多批现场值不代表历史峰值。以下 MB 为十进制，备份另列单位。[原文定位](../DESIGN-COVERAGE.md)所列日期相同，采样时点不同。

## 账户身份 · UX-P0-3

`home_head` 当前指针指向 validated 发布，目录 8 项含“全部”，8 个不同 id、6 个不同 name，唯一重名组内 3 个不同 id 均属同一券商。生成器[给重名项追加末六位](../../../app/lib/home/builder.ts#L396)，仍可能碰撞。取 [首页 accountDisplayLabels](../../../app/components/home/full-homepage.tsx#L55) 原函数 L55–77，以 Node 去类型后在内存对上述目录执行，短标签、全标签分别得到 8 个不同值，8 个 id 原序保持。其结果通过[市场过滤前的统一标签](../../../app/components/home/full-homepage.tsx#L98)送到[顶部选择器](../../../app/components/home/full-homepage.tsx#L282)。

不要把目录同名当成三个页面都盲选。先核对侧栏、切换前后及返回刷新时的标签、可访问名称、持仓和对象归属。仅在出现差异的消费端复用稳定的短标识，别名冲突保留消歧。相同尾号不能推导主子关系，也不能据此合并账户。

## 页空间与填充 · DB-P0-1

主文件 97,098 页 × 4,096 B = 397,713,408 B，auto_vacuum=0。空闲 52,841 页、216,436,736 B（54.42%），原值 25,215 页在本次未复现。其余 B 树合计 181,276,672 B，和空闲页之和与主文件一致。其中载荷 154,083,531 B，页内空余 23,465,532 B。按 [SQLite DBSTAT 定义](https://sqlite.org/dbstat.html)，空闲页与页内未使用空间应分别统计。

|表|行|B 树 B|载荷 B|页内空余 B|溢出页|
|---|---:|---:|---:|---:|---:|
|home_daily|137,088|77,422,592|60,931,633|15,725,495|2,427|
|home_full_module|24|14,241,792|14,207,448|19,976|3,460|
|live_index_result|1|7,536,640|7,527,894|1,371|1,839|
|live_index_directory|1|1,597,440|1,594,622|1,244|389|
|live_index_detail|238|3,604,480|3,440,236|156,809|728|

[日表](../../../db/home-schema.ts#L48)两列 JSON 各占 33,372,509 和 5,668,736 B，复合键两列还占 20,905,920 B。以全记录载荷为分母，物理/载荷约 1.27 倍。模块 JSON 合计 14,206,172 B，物理/载荷约 1.002 倍。原 4.8 倍不能代表可回收比例。[发布回收](../../../app/lib/home/store.ts#L72)受租约、时间和历史版本保护，应按同一发布阶段复测。当前载荷已超过 150 MB，维持记录与索引不变时不应承诺 100–130 MB。先跟踪发布前后高水位、空闲复用和实际备份耗时，只有持续空间压力才在隔离副本比较整理与保留原状，留出 [VACUUM 临时空间](https://sqlite.org/lang_vacuum.html)并核对恢复。

## 连接与统计 · DB-P0-2

[连接初始化](../../../db/sqlite.ts#L43)设置 busy_timeout=5000、写连接 foreign_keys=on，初始化另启 WAL。[已有连接入口](../../../db/sqlite.ts#L131)不重复初始化。新开的只读探针看到 wal、synchronous=2、cache_size=-2000、mmap_size=0、temp_store=0，这些连接级值不能代替线上各写进程实测。115 张非内部表、137 个索引、126 个触发器，当前没有 sqlite_stat1，无法反推从未执行维护。

[SQLite 同步等级](https://sqlite.org/pragma.html#pragma_synchronous)说明 WAL + NORMAL 在系统崩溃或断电后可丢失已提交事务。不要将全库降级列为低风险动作。先在隔离环境以实际查询计划和一次完整导入、发布的耗时及峰值内存为依据，分别比较统计信息、缓存和事务边界。3–5 倍提速未验证。

## 缓存边界 · DB-P0-3

原文六表本次合计 114,348,032 B，executions 为 1,931 行、4,661,248 B。即便排除所有 home_*、live_index_* 及所附索引，剩余 B 树占 59,678,720 B，载荷 51,804,268 B。不能仅靠拆表承诺核心库小于 50 MB。部署库同级 backups 使用 du -sk 实得可读部分 8,754,588 KiB（约 8.35 GiB），两处子目录拒读，无法确认精确总量、实际独占块和可释放比例。

[汇率写入](../../../app/lib/fx/storage.ts#L46)保存 home_fx_history，[计算输入](../../../app/lib/home/source.ts#L72)读取历史时点。变更事件由[事实表触发器](../../../db/home-schema.ts#L327)写入，[现金读取水位](../../../app/lib/cash/cash-execution-watermark.ts#L11)核对触发器定义与自增序列。前缀不能判定可丢弃性。先保留源数据、事件和水位，分清投影、租约与发布指针。只有测得真实等待、已验证缓存丢失重建、过期结果隔离和跨版本恢复后才讨论拆库。未测前台 P95 或 SQLITE_BUSY。

## 单行读写 · DB-P1-1

result、directory 的最大 body 分别为 7,415,684 和 1,482,520 B，另各有 111,961 B bridge。detail 最大 body 为 154,413 B。home_release 共 4 行，均带 preparedSubtotals，最大 manifest_json 26,700 B，未复现数百 KB。home_full_module 最大 payload_json 达 2,255,809 B。

[目录和单标的读取](../../../app/lib/storage/live-index-store.ts#L117)已有独立路径，[完整结果与元数据校验](../../../app/lib/storage/live-index-store.ts#L164)会读大字段。[完整发布](../../../app/lib/storage/live-index-worker.ts#L297)确实替换结果、清空并重插明细、最后写目录。明细摘要依赖目录封印，[部分修改会使目录失效](../../../db/live-index-schema.ts#L49)。不能从溢出页数量推导每次实际磁盘读数。先区分普通读取、校验、完整发布和单标的更新，测反序列化、WAL 增量及封印成本，再考虑分片。

## 导入失效 · DB-P1-2

instruments、import_batches、executions、trade_revisions、daily_candles 各有 14、13、10、9、9 个触发器。executions 分为 INSERT 4（含 BEFORE 1）、UPDATE 3、DELETE 3 个直接候选，仍有 WHEN 条件和间接影响。不能说每次插入必跑 10 个。[账户目录索引](../../../db/library-scope-schema.ts#L67)有 9 个表达式键，完整 SQL 含 9 次 json_extract 和 6 次 json_type 字面调用，含谓词与重复项。数量不能当作解析次数或成本。先核相同输入下的目录、模拟身份、修订、复盘证据和现金失效，再测完整导入，避免用触发器数量作为验收目标。

## 只读复核查询

下列查询只输出结构和汇总。大字段用 octet_length 计字节。对目录三表分别执行行数与 body 长度聚合，表名取上表，bridge 只用于结果与目录。

```sql
PRAGMA page_count;
PRAGMA page_size;
PRAGMA freelist_count;
PRAGMA auto_vacuum;
SELECT name,sum(pgsize),sum(payload),sum(unused),sum(pagetype='overflow')
FROM dbstat GROUP BY name;
SELECT sum(pgsize),sum(payload),sum(unused) FROM dbstat;
SELECT sum(pgsize),sum(payload) FROM dbstat WHERE name NOT IN
 (SELECT name FROM sqlite_schema WHERE tbl_name GLOB 'home_*' OR tbl_name GLOB 'live_index_*');
SELECT count(*),sum(octet_length(native_by_currency_json)),sum(octet_length(money_context_json)),
 sum(octet_length(scope_version)+octet_length(business_date)) FROM home_daily;
SELECT count(*),sum(octet_length(payload_json)),max(octet_length(payload_json)) FROM home_full_module;
SELECT count(*),max(octet_length(body)),max(octet_length(bridge)) FROM live_index_result;
SELECT count(*),max(octet_length(manifest_json)),sum(json_type(manifest_json,'$.preparedSubtotals') IS NOT NULL)
FROM home_release;
SELECT tbl_name,count(*) FROM sqlite_schema WHERE type='trigger' GROUP BY tbl_name;
SELECT name,substr(sql,1,instr(upper(sql),' ON ')-1) FROM sqlite_schema
 WHERE type='trigger' AND tbl_name='executions';
SELECT count(*) FROM pragma_index_xinfo('executions_library_account_directory') WHERE key AND cid=-2;
WITH a AS (
 SELECT json_extract(j.value,'$.id') i,json_extract(j.value,'$.name') n
 FROM home_head h JOIN home_release r USING(release_id), json_each(r.catalog_json) j
 WHERE h.singleton=1 AND r.state='validated'
)
SELECT count(*),count(DISTINCT i),count(DISTINCT n),
 (SELECT max(c) FROM (SELECT count(DISTINCT i) c FROM a GROUP BY n)) FROM a;
```

后续若决定改变结构、持久化格式或数据口径，按[数据库政策](../../../conf/DATABASE-POLICY.md)保留备份与恢复证据，先在新鲜部署备份演练，再做部署版本同步、切换与一致性验收，完成后才能推送。本轮没有实施改动。
