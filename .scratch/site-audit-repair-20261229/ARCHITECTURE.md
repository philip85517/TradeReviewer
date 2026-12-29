# 巡检补充 · 七个架构维度与原 26 项的修复安排

**先解决两个风险。** 同一份阶段总结被两个标签页编辑时，旧稿可能覆盖新稿。交易库的一般读取还会携带其他范围的总结正文。先在原分析修复中补齐保存冲突和读取边界，再沿现有页面、行情及发布任务收敛依赖。其余结构项按证据推进。

本次用户将七个维度加入[原 26 项](../site-audit-wayfinder-20261229/README.md)。以下为新增的检查与修复任务，原项的编号、判定和历史证据均保留。七个检查维度不等于七个已确认的线上故障。初扫时所有任务均开放，后续进度见[集成验收](FINAL-ACCEPTANCE.md)。原项的适用范围见[原矩阵](../site-audit-wayfinder-20261229/DESIGN-COVERAGE.md)，在制切片见[实施矩阵](DESIGN-COVERAGE.md)。

## 范围与方法

2026-12-29，固定 Git 对象 `5cf4baf80f065500808fecf97bf38e930212079b`。从 Git 读取 app、db、scripts、worker、build 和 proxy.ts。用 TypeScript AST 提取本地相对路径和 @/ 路径的 import、export from 和字面量 require，按源和目标去重，计算强连通分量。排除类型声明、显式纯类型依赖、测试目录与常规测试后初扫 932 个文件。再排除两个 node-test、一个 test-support 和一个 test-fixtures 文件，复扫 **928 个 JS/TS 文件、2,350 条静态依赖、5 个循环依赖组，涉及 18 个文件**。其中 app/components 341、app/api 55、app/lib 460、db 20、scripts 34、worker 1、build 2、其余 15。另计 93 个 CSS 文件。24 处可解析的动态导入单列，未参与判环。未发现 app/lib 或 db 直接静态反向导入 app/components 或 app/api。

静态依赖包含构建和预览入口，不能说明线上包大小、实际请求、初始化错误或索引性能。未分析计算生成的路径、第三方包内部、Python 工具或实际发布包。下文源码行号按固定提交核对，工作树在制改动另列。仅做只读源码检查、内存反例与文档检查，未运行服务、写库、生成发布件或开展负载测试。

## 合并到现有修复队列

下表按主要责任只登记每个原项一次。一个切片涉及多维度时复用同一份验收证据。没有充分证据的原项继续保留原进入条件，不能因为分到一组就直接改造。

|次序与任务|原项|本次判定与合并方式|
|---|---|---|
|P0 [81 并发保存与异步一致性](issues/81-write-consistency.md)|UX-P0-1、UX-P1-2、PERF-P0-3|旧基线覆盖反例成立。合入 [04 分析](issues/04-analysis.md) 和 [05 复盘](issues/05-recall.md) 的验收。行情取消与迟到响应独立验证。|
|P0 [82 数据访问与业务边界](issues/82-storage-boundary.md)|DB-P0-3、DB-P1-1、PERF-P1-1|查询的字段范围过宽成立。先限制读出的字段，单独测字节数、解析成本与快照一致性。保留原拆库、分片的证据门槛。|
|P0 [83 领域口径与前后端复用](issues/83-domain-rules.md)|UX-P0-3、VIS-P1-3、DB-P1-2|同名编号变动可复现。支持市场内的币种映射一致，未知市场默认值分叉。与 [02 排序和指标](issues/02-order.md) 共同核对。|
|P0 [84 跨页状态与恢复](issues/84-state-ownership.md)|UX-P0-2、UX-P1-1、UX-P1-3、ARCH-P0-2|旧逻辑会回落首组。优先统一选择与恢复，保持旧链接。复用 [03 数据页](issues/03-data.md) 和分析旅程。|
|P1 [85 模块依赖与循环](issues/85-dependencies.md)|ARCH-P1-1、ARCH-P1-2、PERF-P0-1|五组静态环成立。先做复盘叶模块和首页公共函数的小步拆分。原型是否进入生产包仍需独立证明。|
|P1 [86 组件与样式治理](issues/86-ui-system.md)|VIS-P0-1、VIS-P0-2、VIS-P1-1、VIS-P1-2|全局层叠和组件重复是风险信号。先按[图表](issues/06-chart.md)、导航、排序和首页实际旅程比对，不批量重写样式。|
|贯穿全程 [87 可测试性与变更成本](issues/87-verification.md)|ARCH-P0-1、DB-P0-1、DB-P0-2、PERF-P0-2、PERF-P1-2、PERF-P1-3|冻结版本、样本与失败路径。先用[日志](issues/01-log.md)及写冲突验证异常边界，其他性能和维护项沿用逐项测量条件。|

## 关键证据

### A　旧稿覆盖

[保存按钮](../../app/components/insights/review-summary.tsx#L373)在提交时重新生成 updatedAt。[路由](../../app/api/storage/review-summaries/route.ts#L51)传递新正文。[SettingsRepo](../../app/lib/storage/sqlite/settings-repo.ts#L51)只在已有记录时间严格大于输入时间时拒绝，查询与 upsert 之间也未包在同一个写事务。即使所有请求串行，旧编辑会话也可以在更晚时刻提交。当前[持久化用例](../../app/lib/storage/review-summary-storage.test.ts#L48)只覆盖输入时间更早的情况。

内存核验取固定版本的 SettingsRepo、isReviewSummaryNote 和 reviewSummarySettingKey 实现。以 Map 模拟 SQL 读写及 JSON 序列化，未连接 SQLite。测试记录为合成账户、同一市场及同一期间，时间依次为 00、01、02 秒。

|动作|实得|修复后要求|
|---|---|---|
|存初稿，甲乙分别读取同版|两份初稿|保留同一基准版本|
|甲保存 A，乙用旧稿在 02 秒保存 B|两次返回 true，最终为 B|甲成功，乙冲突，数据库仍为 A，乙保留文字并可核对差异|
|发出更早的 00 秒写请求|false|仍拒绝陈旧基准|
|另一旧稿使用与存量相同的 02 秒|true|内容不同不得凭时间相同放行|

结论仅证明算法会接受陈旧写入。没有真实用户丢稿证据。参考[已有复盘版本校验](../../app/lib/recall/server-repository.ts#L328)和[事务](../../db/sqlite.ts#L158)，对独立总结键在事务内比较读取时版本并写入。把不存在与未知基准分开。版本由服务端生成，时间只作展示。兼容旧稿和旧客户端的读写行为要单独演练，不能给旧写请求留绕过路径。

### B　普通读取含无关总结正文

[SettingsRepo.getSettings](../../app/lib/storage/sqlite/settings-repo.ts#L15)读取全部 app_settings。上述内存样本经 getSettings 可读到完整合成总结。沿调用链核对到[设置接口](../../app/api/storage/settings/route.ts#L8)、[完整启动及索引目录](../../app/lib/storage/sqlite/workspace-query-service.ts#L77)、[目录设置](../../app/lib/storage/sqlite/workspace-query-service.ts#L121)、[单账户单标的读取](../../app/lib/storage/sqlite/library-scope-query.ts#L160)。[摘要专用接口](../../app/api/storage/review-summaries/route.ts#L24)已经按范围和期间读取。

这说明载荷会混入无关内容，未证实越权或实际延迟。首选读取时按消费者投影，核对图表、FX、迁移和资金设置所需键，保留迁移与备份的完整读取。用不同账户和期间的唯一合成标记逐份搜索返回体，普通首屏与目录结果应无正文，专用读取应只返目标。不可只在组件渲染时隐藏。

### C　领域与状态

1. [共享账户标签](../../app/lib/reviews/review-queue.ts#L138)按当前同名集合排序编号，[首页](../../app/components/home/full-homepage.tsx#L55)使用标识片段。实际执行基线函数，同名 B、C 中 B 显示账户1，新增 A 后 B 显示账户2，仅 B 时编号消失。该反例说明展示不稳定，未证明交易身份错绑。
2. [客户端仓储](../../app/lib/storage/sqlite-repositories.ts#L33)与[服务端仓储](../../app/lib/storage/sqlite/instrument-repo.ts#L19)默认 USD，[浏览器导出](../../app/lib/storage/browser-state-export.ts#L115)默认 CNY。现有[四个支持市场](../../app/lib/market/request-policy.ts#L9)结果相同。应为未知输入设计显式结果，保留已记录原币，禁止据此回填历史。
3. [共享范围](../../app/lib/reviews/shared-scope.ts#L39)先解析回合性质，[阶段总结](../../app/lib/reviews/review-summary.ts#L109)另行决定性质和运行。需要用来源与入口不一致、TradingView 归一和旧模拟运行构造样本，核对最终 ID 集。不能把净盈亏、收益率和持仓资格强行统一。
4. 基线 use-workspace-insights.ts 第 77–78 行默认首组，use-workspace-market-reads.ts 第 334、421 行未按分析页签限制完整日线读取。工作树已出现独立会话、按分析选择生成 historyKey、仅接受明确 not-found 的总结读取等在制修复。不得重复立项或算作验收通过。核对[会话](../../app/components/insights/analysis-session.ts)、[范围和行情键](../../app/components/workspace/use-workspace-insights.ts#L101)、[行情批读](../../app/components/workspace/use-workspace-market-reads.ts#L342)及[批次响应校验](../../app/lib/storage/sqlite-http-client.ts#L216)。特别测切回旧范围前后草稿、迟到保存、非法会话、被禁用的存储和模拟运行切换。

### D　五个依赖组与切入点

|分组|已核对的反向依赖|建议的第一刀与不变量|
|---|---|---|
|复盘文档 6 文件|[document](../../app/lib/recall/document.ts#L2)调用 exit-evaluations、manual-evaluations、plans、retained-bundles、storyboard，它们回引文档中的校验错误或克隆函数|下移错误与克隆，保留原导出、错误对象身份、旧文档验证和 undefined 处理。|
|复盘和查询 3 文件|[sqlite-store](../../app/lib/storage/sqlite-store.ts#L38) → [workspace-query-service](../../app/lib/storage/sqlite/workspace-query-service.ts#L13) → [server-repository](../../app/lib/recall/server-repository.ts#L17) → sqlite-store|将只读摘要投影与写入仓储分开，保持同一数据库快照，正文、图片不进入目录。|
|首页发布 3 文件|[builder](../../app/lib/home/builder.ts#L29) → [full-projection](../../app/lib/home/full-projection.ts#L2) → [contribution-allocation](../../app/lib/home/contribution-allocation.ts#L8) → builder|分离共享序列化函数，保留已有发布标识、排序、金额和版本。|
|首页计价 4 文件|[period](../../app/lib/home/period.ts#L4) → [fees](../../app/lib/home/fees.ts#L11) → [finance](../../app/lib/home/finance.ts#L1) → [split-valuation-safety](../../app/lib/home/split-valuation-safety.ts#L1) → period|下移 decimal、validDay、nextDay 等纯函数，核对费用窗口、分拆日、精度与缺值。|
|首页读写 2 文件|[store](../../app/lib/home/store.ts#L273)调用 FullHomeStore 发布，[full-store](../../app/lib/home/full-store.ts#L440)调用 HomeStore 读取|将发布编排与只读入口分开，先测事务失败、当前指针、完整投影和恢复，再调整调用方向。|

### E　界面和可维护性

[全局样式入口](../../app/globals.css)直接导入六个业务与布局样式文件。93 个样式源文件中有 30 个以 .module.css 结尾。文件名不能证明实际加载量。基线 [recall-b-footer.css](../../app/components/recall/recall-b-footer.css#L376) 存在 31 处 !important 文本匹配，包括减少动效规则，不能一键清除。按已确认控件冲突迁移，保留无障碍、键盘与窄屏规则。

[复盘容器](../../app/components/recall/recall-workspace.tsx#L177)有 46 个 useState 调用点，[图表](../../app/components/chart/replay-chart.tsx)有 22 个 useEffect 或 useLayoutEffect 调用点。只将其作为定位状态所有权的线索。优先核对草稿、回放时间与视口恢复的交叉影响。没有冲突或返工证据时不强拆。

## 验收边界

源码反例、隔离持久化、真实交互与独立视觉证据分开记录。先复用原五回合、单账户和同名样本，再增加两标签页和多范围标记。实际写验证限定显式隔离数据库。涉及持久化语义须遵循[数据库政策](../../conf/DATABASE-POLICY.md)，远端推送前完成部署版本同步、切换和一致性验收。未授权部署、推送、清理或直接修改历史数据。
