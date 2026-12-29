# 界面和请求的 14 项复核

[范围及原文行号](../DESIGN-COVERAGE.md) · [研究票](../issues/03-surface.md)。版本 5cf4baf80f065500808fecf97bf38e930212079b。2026-12-29，surface 独立核对代码、已有测试契约和协调者提供的同版本截图、页面尺寸、可访问树及请求记录，未修改产品或重跑测试。下文路径以 app/ 为根。证据名为协调者隔离会话的本地文件基名，图像、可访问树和原始请求留在私有目录，正文只取汇总。Chrome 159.0.8154.113，默认 1440×900，DPR 1，另查 390×844。判定限于所列旅程，未评分，未接受任何修复。原始设计参考为行动计划对应段落、现有组件与测试，未提供额外画板。

## 先防止误读与丢失状态

|原项|一手证据与判定|建议与验收边界|
|---|---|---|
|UX-P0-2|**两种顺序并存，提示易误读。** fills → sort → resort → asc 显示成交行升序，点击变降序，刷新保留，键盘可切回。上方“最近成交在前”紧邻开始复盘，来自回合队列的 effectiveSort，见 components/library/library-header.tsx:158–160,446–448。成交日期用独立方向，lib/trades/live-fills.ts:69–87，components/library/live-fill-list.tsx:68–79,126、live-browse-url.ts:123,264,284 及同名测试:61–70。|提示加“复盘队列”，表头明确“成交明细”顺序。保留默认方向，分别验首尾、同日并列、跨页、刷新、实际进入队列的首回合。勿让两种排序互相改写。|
|UX-P0-3|**当前样本未见三项同名，跨页身份表达不同。** accounts 展开的首页用短片段，fills、summary 的共享账户 8 选项均无重复文本，局部 13 个范围也无重名。首页按同名组截取不同片段并兜底编号，components/home/full-homepage.tsx:55–76,98–106；共享目录、回合和总结按稳定 ID 序编号，lib/trades/live-directory.ts:50、lib/reviews/review-queue.ts:138–155、review-summary.test.ts:218–231。|比对同 ID 在各入口、账户子集与新增同名后的显示，保留脱敏和原始 ID 绑定。不能从编号、尾号或数据库同名推出主副关系，先不改库。若确认错绑，升为阻断。|
|UX-P0-1|**存在两层范围，未见完全脱节。** summary 与 pattern 顶部“全部账户”，下方只选一组。相同范围 20，阶段总结有效 18，模式有效 15、排除 5，后者已有排除说明。components/workspace/use-workspace-library-model.ts:96–111 先按共享条件构造候选，use-workspace-insights.ts:71–78 从候选保留原组或取首组；lib/reviews/review-summary.ts:102–119,170–201 按账户、市场、性质、模拟批次、币种及日期切分。components/insights/review-summary.tsx:239–249,399–410 草稿隔离和样本说明，components/workspace/workspace-insights-patterns.tsx:96–99 再过滤。|标明“可选账户”和“本次统计”，突出本币、有效数/总数和排除理由。切换失效组显示更换提示或明确空态，验两个账户、无数据、跨币种、来回切换草稿及日期。不将单组汇总直接改成全账户求和。narrowed 未改变选项，另查 x-summary → x-account → x-pattern → x-return 确认全局改为单账户后候选从 13 缩至 3，本次范围变为 21，两个标签均显示 14 个有效样本。x-reload 又回到全部账户、13 组，需明确重载记忆策略。|
|VIS-P1-3|**主次顺序和符号不一致，没证据说明数值串列。** stocks 所见“收益率、净盈亏”为一格两个排序按钮，行内净额优先、另列带标签的收益率，components/library/library-stock-rounds.tsx:490–498,589–610。stocks 与 episodes 的胜率带正号，stats 同值无正号，library-performance-summary.tsx:297–306、statistics-panel.tsx:83–85。stats 的上刻度靠近零，样本仍可辨；琥珀色数字有 title 和图下“净额待确认”解释，缺直接图例。statistics-panel.tsx:114–149 的三刻度没有像素避让。|同一格表头、主副值及读屏顺序一致，两排序分别验证，用独立样本核算金额/百分比；仅胜率统一无符号并保留未知值。图例标明待确认数量，极偏分布下保零线、避让刻度，核对断线及未知分母。|
|UX-P1-2|**返回可用，文字被隐藏。404 有意表示空文档。** review 仅为回合列表。workspace 可访问树有“返回交易库”，实图左上仅箭头，back 回到列表。components/workspace/workspace-recall-host.tsx:122–126 依据来源返回，components/recall/recall-a.css:122 裁去文字。api/storage/recall/route.ts:30–38、lib/recall/repository.ts:54–74 及 repository.test.ts:27 约定 404→null，200 需验证文档和回合 ID。本次 indexed-requests 的所选回合为 200。|宽屏补显示来源，窄屏保留可访问名。复核筛选/滚动、未保存退出、来源、无记录和真实错误。不要只改单端为 200 空对象，客户端会拒绝；不把所有读取错误吞成空记录。|
|UX-P1-1|**切换时高度和可见性不同。** market 首屏无展开选择器，imports、health、index 有三个。components/data-management/data-management.tsx:208–228,250–264 仅行情折叠全局条，行情与导入不受账户筛选，健康沿用当前范围，索引是实盘全部账户。|保持标题和 Tab 位置，区分当前页控制与全局记忆，非适用页展示固定作用范围。各页切换前后验选择保留、实际数据与操作目标，避免全量维护被误认为单账户。|
|UX-P1-3|**长地址成立，双可访问主区未复现。** home 地址长度 1312，page.tsx:30–41 转发查询，components/home/full-state.ts:95,148–155 从会话和链接恢复并写入两个 JSON。strategy、experiments 各有两个 main 节点，但同时可见和可访问树各仅 1 个，components/strategy/strategy-home.tsx:189,243 使用 hidden。|先约定可复制的最小状态及旧链接兼容，跨会话、刷新、后退、滚动与草稿均可恢复再切换。无须仅凭节点数量强制卸载编辑器。|

## 视觉及响应式边界

|原项|一手证据与判定|建议与验收边界|
|---|---|---|
|VIS-P0-1|**总体图过大成立，永久裁切未证实。** pattern、scatter 的总体赔率图 1204×1204，比例 12.04，圆直径 72.2，线宽 1.25 用户单位且无非缩放效果，滚动居中时顶底超视口。两张可读替代表格标题均占正常空间。components/insights/outcome-structure.tsx:172–189,198–248,501 和 outcome-structure.module.css:191–233,310–321,491–506；总体图与宽屏市场组规则不同，单聚合点有条件交互。|限制总体图尺寸和笔触，避免缩小点击区；分别验总体/分组、端点、极值、焦点、Enter/空格。替代表格可折叠，保留可发现入口、表头及键盘访问，核对图表数字一致。|
|VIS-P0-2|**窄屏入口形态割裂。** home390 保留约 72px 左栏，library390 顶部菜单、计价及搜索分行，strategy390 同时显示横排导航与策略台菜单。三页未见文档水平溢出，不能据此排除局部拥挤。components/room-navigation.tsx:29–48、workspace/workspace-navigation.tsx:34–56、strategy/strategy-home.tsx:54–71。|统一窄屏主导航，保留页面内操作、返回和编辑保护。复核 390×844、断点两侧及桌面，展开/收起、焦点归还、首个任务可见、控件未遮挡。物理触摸未验证。|
|VIS-P1-1|**仅部分选择器出现两个方向符号。** strategy 与 strategy390 同时可见“版本发布 ↓”和原生展开符，experiments 和共享账户是反例。components/strategy/catalog.tsx:373–385 明写升降序，第二个符号用于展开。|把排序方向改成“最新优先”等清晰选项，保留原生展开、键盘与排序语义。复核不同方向及翻页重置，不全站删除原生箭头。|
|VIS-P1-2|**占位和详情发现性成立，四种同类 Tab 与低对比图标未证实。** home 的市场、周期和趋势控件用途不同，DOM 有两空行，components/home/holdings.tsx:44–54 固定 8 槽。full-homepage.tsx:284,307 挂载组件，metric-cards.tsx:175–182、metric-cards.css:26–37 使用整卡按钮，默认隐藏“口径详情”文字，悬停/焦点/错误才显。x-focus 可见详情提示，x-click 已出现浮层，未据过渡态评估对比度。|同用途控件统一层级，按稳定高度需求保留或移除空槽，考虑常显详情提示。核对 0、少于 8、满页、翻页、触摸及键盘，验证页面不跳动。|

## 性能与请求归因

|原项|一手证据与判定|建议与验收边界|
|---|---|---|
|PERF-P0-3|**大量逐标的读取成立，竞态和首屏阻塞待证。** ins-requests 在总结→模式共 238 个 market-data GET，153+85，均 200，按 URL 与请求体摘要共 238 个不同键。阶段只代表发起时间。components/workspace/use-workspace-market-reads.ts:419–437 只为数据视图满足条件的库存读启用批次，market-read.ts:321–335 否则按标的。lib/storage/sqlite-http-client.ts:215–249 和 api/storage/market-data/route.ts:26,80 已支持最多 8 项 POST 批读，不能按 POST 推定写入。|分开测总结可用、模式数值稳定及后台结束时间，先核对哪些标的确需历史数据，再按需求延后或复用批读。验取消后无旧响应覆盖、失败局部可重试、有效样本/缺失原因相同。|
|PERF-P1-1|**目录较大和多批读取成立，重复竞态未证实。** indexed-requests 目录成功两次，响应体 936997、932710 字节，按首入和重载分别有 29、30 个 library-market POST，均 200。i-start → i-stock → i-episode → i-stats → i-list 均呈现相应视图，切换四步期间未记录新增 library-market 请求。响应体长度不等于压缩传输量。lib-requests 另见目录中止和 409 后走 bootstrap，不能混算。api/storage/live-directory/route.ts:22–24,53–66，components/workspace/workspace-bootstrap.ts:255–276。use-workspace-market-reads.ts:287–314 持仓优先、分组最多 8 项、批次键包含输入，lib/market/home-market-read-scheduler.ts:49–62,183–196 已限制并发且复用在途同键。|按目录命中、失效、重载分别测首个可操作时间、解析与传输、同键重复及取消理由。保留版本校验、持仓优先和失效回退，证据指向后才缩包或改调度。|
|PERF-P1-3|**当前页没有窗口化，但已有分页。** stocks、episodes 全页元素 3279、3193，含导航、汇总等。components/library/library-stock-rounds.tsx:549–566,614–627 与 review-queue.tsx:45,127–135,235,321 每页最多 100。原文 70 行计数不能直接外推全部记录，普通 tr 统计也会漏非表格行。|先对页内展开、选择、滚动、切页和返回定位做剖析。若主要耗时确在行渲染，再比较减少重复渲染、分页调整与窗口化，保留可变高度、键盘焦点和选中状态。|

上述网络统计按请求发起阶段划分，未据此归因用户单次点击，未以后台请求总时长替代首屏耗时。尚未独立验证跨会话草稿持久化、真实触屏、全断点、空回合运行态、场景化性能预算和负载，不据此宣告整页或整站通过。
