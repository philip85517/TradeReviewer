# 普通设置读取边界修复报告

状态：实现者报告，未接受。协调者负责真实浏览器、HTTP 响应体和集成验收。

## 触发与范围

- 触发：`issues/82-storage-boundary.md`、`ARCHITECTURE.md` B、`DESIGN-COVERAGE.md` 的 82 补充任务。
- 已核对：`settings-repo.ts`、`browser-migration-service.ts`、`workspace-query-service.ts`、`library-scope-query.ts`、设置 HTTP 路由、阶段总结专用路由、TradingView 专用快照，以及 cash/FX/principal 的精确键读取。
- 修改仅限设置读取仓储、浏览器迁移的完整读取边界、针对性持久化测试和本报告；保留并发保存/版本检查修改，不改通用 workspace、API、数据库 schema、备份格式或导出语义。

## 读取/控制登记

|入口或控制|作用范围|当前边界|证据|
|---|---|---|---|
|`SettingsRepo.getSettings()`|普通设置、图表设置 HTTP GET、bootstrap、live directory、单账户/单标的 bootstrap|SQL 在读取入口排除 `key LIKE 'review-summary:v1:%'`；其它 chart、FX、cash、principal 设置仍返回|`settings-repo.ts` 的 `getSettings()`；隔离测试同时检查 `getBootstrap().settings`|
|`SettingsRepo.getReviewSummary(scopeId, rangeId)`|阶段总结专用读取|按编码后的单一范围/期间键读取，并保留对象 scope/range 校验；不经普通设置投影|现有 `review-summary-storage.test.ts` 与专用 API 路由|
|`BrowserMigrationService.mergeBrowserState()`|显式浏览器迁移|使用 `getSettingsForMigration()` 的完整设置投影做重复/冲突分类，再按 payload 写入；不会因为普通投影隐藏阶段总结而误报新增|隔离迁移样本：已有总结再次迁移报告 `duplicate: 1`|
|TradingView account migration snapshot / complete export|专用完整快照/恢复语义|保留其直接 `app_settings` 全表扫描；未改成普通读取投影|`tradingview-account-migration-snapshot.ts` 的 `REFERENCE_TABLES` 保持不变|
|cash/FX/principal direct reads|领域专用设置|均按各自精确 key 读取，不受 `review-summary:v1:` 过滤影响|`cash-baseline-store.ts`、`fx/storage.ts`、`account-principal-provisional-store.ts`|

## 实际查询范围与样本

普通读取的实际 SQL 范围为：`app_settings` 中 `key` 不以 `review-summary:v1:` 开头的行，按 key 排序；解析仍逐行执行 `parseJson(value_json, "setting value")`。完整迁移读取范围为同表全部行，供迁移冲突分类专用。

隔离样本写入一个图表标记和一个带唯一范围/期间标记的阶段总结正文。普通 `getSettings()` 及 bootstrap 只观察到图表标记；迁移 payload 带回同一总结键时观察到 1 个 duplicate，数据库正文仍可由专用 `getReviewSummary()` 读取。未启动 HTTP 服务，因此没有伪造响应体或宣称浏览器响应字节数；解析前 HTTP 字节数、目录/单标的响应体搜索以及双账户双期间真实接口样本仍由协调者验证。

## 验证矩阵

|验证项|结果|边界/未验证事项|
|---|---|---|
|`app/lib/storage/review-summary-storage.test.ts`|PASS，新增普通读取/完整迁移隔离样本；与既有总结保存用例一起通过|未替代真实 HTTP|
|针对性命令 `review-summary-storage.test.ts` + `sqlite-store.test.ts`|PASS，2 files / 85 tests|覆盖隔离边界和既有浏览器迁移回归；未运行全仓测试|
|普通 settings / bootstrap|PASS，阶段总结唯一正文不出现在返回对象|live directory、library scope 的真实 HTTP 响应体尚未由浏览器核对|
|图表、FX、cash、principal 设置|代码边界未改变|需协调者在隔离服务中核对缺失键反例|
|专用阶段总结读取|保留精确范围读取和对象校验|未核对跨账户/跨期间 HTTP 响应字节样本|
|完整备份/导出/恢复|未改专用全表语义|未运行真实备份恢复；数据库写入与部署库均未触碰|

## 约束记录

- 未启动服务器、未操作真实库、未运行构建或全仓测试、未新增依赖。
- 未声称浏览器或视觉接受；报告仅记录代码边界与隔离单测证据。

## 第二批 82 边界复验（实现者追加，未接受）

### 触发、范围与排除

本次由 `issues/82-storage-boundary.md` 和第二批 `DESIGN-COVERAGE.md` 的 X-READ 要求触发。只补 `app/lib/storage/live-index-store.test.ts` 的隔离仓储断言；未修改服务、通用仓储、数据库 schema、原始数据或被禁止的总结存储测试。

### 真实读路径与强制分支

- 索引命中：`WorkspaceQueryService.getBootstrapJson()` 读取 `liveIndexRevision()`，用 `matchingLiveResult()` 校验密封摘要，然后拼接 `liveBody()`；此路径保留索引配对字段，但 `SettingsRepo.getSettings()` 过滤 `review-summary:v1:`。
- 失效回退：在同一临时库发布索引后更新标的元数据，使 `liveIndexRevision()` 改变；`matchingLiveResult()` 不再命中，入口转到 `reads.getBootstrap()`，因此没有旧 `livePairIndex`，同时仍使用普通设置投影。
- 目录/单标的：命中分支使用 `getLiveDirectory()` 与其 `liveDirectoryRevision`，单标的用相同修订调用 `getLiveDetail()`；两者均未返回总结正文。

### 隔离样本与查询范围

测试建立独立临时 SQLite 库，写入两个账户的成交对，并写入四个独立的总结键（两账户 × 两期间），另写入一个图表设置、现金、FX 和本金设置。专用读取逐键读取四个目标并确认缺失期间为空；普通设置/bootstrap、索引命中 bootstrap、失效回退 bootstrap、目录和单标的仅检查总结正文不出现，同时确认四类领域设置仍存在。没有记录真实账户、交易或总结正文；断言仅使用合成值和字段形状。

### 结果

|样本|结果|证据|
|---|---|---|
|有效索引命中，`getBootstrapJson(true/false)`|PASS|`livePairIndex` 存在；四个总结正文均不在序列化结果；chart/cash/FX/principal 设置保留|
|修订失效回退|PASS|标的更新后状态为 `dirty`；回退结果无 `livePairIndex`，四个总结正文仍不在序列化结果，四类设置保留|
|目录与单标的|PASS|目录和目标单标的读取均未包含总结正文|
|专用总结读取|PASS|四个账户/期间键分别命中；不存在的期间返回 `undefined`|
|针对性测试|PASS|`npm run test:unit -- --run app/lib/storage/live-index-store.test.ts`，1 file / 35 tests|
|实际 HTTP、备份恢复|NOT VERIFIED|由协调者在新鲜临时副本中负责；本轮未启动服务、未做备份恢复|

### 协调者 HTTP 探针方法

在新鲜临时副本中先用 `TRADEREVIEW_DB_PATH=/绝对路径/isolated.sqlite` 初始化并写入两个账户×两个期间的合成总结和普通设置，运行一次 live-index worker 直到 `liveIndexStatus` 为 `ready`。服务启动时保持同一个显式 `TRADEREVIEW_DB_PATH`，再请求：

1. `GET /api/storage/bootstrap` 与 `GET /api/storage/bootstrap?live=effective`，记录响应字节数并确认正文标记不存在；此时是索引命中。
2. 在同一副本更新一个标的的元数据（或写入会使 `liveIndexRevision` 改变的事实），不要重建索引；请求相同两个 bootstrap URL，确认无旧索引字段且仍无总结正文；此时是修订失效回退。
3. 从命中响应取 `liveDirectoryRevision`，请求 `GET /api/storage/live-directory`、`GET /api/storage/live-directory?instrumentId=<目标>&revision=<该修订>`；确认目录和目标单标的只含各自必需字段，且不含总结正文。失效后用旧修订请求应为不可用，而不是返回完整 bootstrap。

探针应只搜索合成正文标记或字段名，不记录原始账户、交易内容或完整响应；先记解析前 UTF-8 字节数，再做 JSON 字段断言。
