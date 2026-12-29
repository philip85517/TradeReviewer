# 巡检修复 · 设计覆盖

总范围与版本沿用[原文矩阵](../site-audit-wayfinder-20261229/DESIGN-COVERAGE.md)，每批补充本次涉及的元素。首批依据[修复设计](../site-audit-wayfinder-20261229/UX-REPAIR.md)及[账户决议](../site-audit-wayfinder-20261229/comments/04-scope/20261229T155916Z-resolution.md)。没有外部画板，以下文件名相对本工作树 .data/site-audit-private/，为 5cf4baf80f 的历史实图，布局变化以书面设计为准。协调者掌握整页视觉、集成、持久化、控件验收和版本证据。实现者不签视觉。UI 触发局部控件检查，保留 1440×900、390×844 及相关断点两侧，原始字号、导航、焦点和热区，紧邻操作的标题、主体不应无意位移。按初始页和一次翻页登记，按真实鼠标、键盘，另记触摸。记录前中后、返回、刷新、失败。仅改日志不涉及界面。

|原项及设计行|元素与基线|负责人与范围|用户操作及反例|证据与状态|
|---|---|---|---|---|
|PERF-P0-2 L73|发布 IPC、成功失败行，无 UI|log，首页 worker|模拟长数据、异常、重试，限长与脱敏不影响结算|[切片](reports/log.md) · [集成](FINAL-ACCEPTANCE.md) 局部通过|
|UX-P0-2 L72|队列提示、日期表头、翻页，fills.png sort.png resort.png|order，交易库|升降、刷新、翻页、回退，队列不随表格变化|[切片](reports/order.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|VIS-P1-3 L62|标的表盈亏和收益率两按钮、胜率、图例刻度，stocks.png episodes.png stats.png|order，交易库|分别排序看值与焦点，零、未知、极端值不误标|[切片](reports/order.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|UX-P1-1 L71|行情、导入、健康、索引页签、筛选，market.png imports.png health.png index.png|data，数据页|单户切四页再返回，页签和内容顶部同宽稳定，作用范围正确，保留选择|[切片](reports/data.md) · [集成](FINAL-ACCEPTANCE.md) 局部通过|
|UX-P0-1 L7–63|分析账户、计价、市场、日期、样本、页签、草稿，summary.png x-account.png x-pattern.png|协调者，范围模型及集成|先五回合样本，再实盘全部→单户→单市场→复盘返回和刷新，失效、未保存及缺汇率单列|[切片](reports/analysis.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|UX-P1-2 L70|复盘返回箭头与文字、读取、未保存保护，review.png x-click.png x-return.png|data，复盘返回及文档读取|交易库、分析、直达进入，丢失文档和未知回合、错误 404、503、回合错配、冲突，保护草稿，返回焦点与选择|[切片](reports/recall.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|PERF-P0-3 设计 L77|分析阶段总结可读、模式路径、行情重试，summary.png x-pattern.png|协调者，分析历史行情订阅|不看路径时无批量行情，切换范围清除无关在途，核对样本和缺失原因，保留非分析读取|[切片](reports/analysis.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|VIS-P0-1 设计 L76|模式收益、赔率、分组与可读表，scatter.png x-pattern.png|order，图表|总体、分组、密集点、极值、键盘打开与返回、窄屏|[切片](reports/chart.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|UX-P0-3 设计 L69|账户选择器、选中项、标题与首页持仓，accounts.png x-account.png home.png|log，账户显示名|同名三项、加第四项、改别名、筛窄与返回，识别标记稳定，原始 ID 不改|[切片](reports/identity.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|VIS-P0-2 设计 L76|三处主导航入口、菜单、返回，home390.png strategy390.png library390.png|log，首页与策略的导航组件及自身样式，协调者交易库|沿用交易库主导航窄屏入口，保持页面独有操作和桌面；键盘和触摸开合、焦点，断点前后|[切片](reports/nav.md) · [集成](FINAL-ACCEPTANCE.md) 局部通过|
|VIS-P1-1 设计 L76|策略目录排序，strategy.png strategy390.png experiments.png|data，策略目录|清晰方向文字，原生展开符不变；同键反向、分页回首、键盘|[切片](reports/strategy.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|VIS-P1-2 设计 L76|首页持仓与口径，home.png home390.png|order，持仓表格局部与口径|翻页保高度、无空白行、口径入口可见可聚焦，不改整卡行为|[切片](reports/home.md) · [集成](FINAL-ACCEPTANCE.md) 部分验证|
|PERF-P0-1 设计 L77|完整发布、分区、写入、复用，非 UI|协调者，隔离库与构建入口|无变化独立核对实际写入与完整耗时、分段，内容相同与正确性优先|[切片](reports/release.md) · [集成](FINAL-ACCEPTANCE.md) 局部通过|

补充架构任务依据 [七维检查](ARCHITECTURE.md)。81 并发与 84 恢复并入分析、复盘。82 通用设置读取由 data 负责，仅涉及普通查询与迁移边界，无视觉设计变化。用两个范围的标记、原有快照与迁移测试和真实接口验证。83 身份由 log 负责。85 先由 order 核对静态依赖和低风险叶模块，入口兼容与边界见对应任务，禁止修改计算口径。86 与 87 并入上述控件和各批验收。分析、数据页独立视觉由 log 复核，协调者负责其余切片及最终整合。

## 第二批复核与修复

2026-12-29 16:55:54 UTC，5cf4baf80f 加 v6，沿用首批矩阵与控件范围。[集成记录](SECOND-ACCEPTANCE.md)由协调者维护。先核对数据读写，样本通过后再看性能。UI 仅涉及下列局部路径，1440×900、390×844 及断点前后，未更换导航、字号和层级。

|原项和规格|元素、参考图|负责人和交付|旅程、预期与反例|验收位置|
|---|---|---|---|---|
|81、04，ARCHITECTURE.md A 及 UX-REPAIR L63|X-SAVE 读取、保存、冲突、继续，.data/site-repair-private/conflict.png 和 persisted.png|order 负责总结服务端协议与可选 revision，协调者负责客户端、会话与界面|旧稿首次写入升级，新稿再次修改、相同时间与更晚的旧稿均不得覆盖，消息延迟仍保留原稿，真实库和 UI 分验|[第二批](SECOND-ACCEPTANCE.md) · 总结并发、升级与草稿局部通过|
|82，ARCHITECTURE.md B|X-READ 索引和设置，后端无视觉改动|log 负责仓储反例，协调者负责实际 HTTP|命中、失效回退、目录及单个标的只读必需内容，旧总结仍可用，读错不放空|[第二批](SECOND-ACCEPTANCE.md) · 读取边界与失效回退局部通过|
|09，UX-REPAIR L76、矩阵 VIS-P1-1|S-SORT 排序方式、重置、页码，.data/site-audit-private/strategy.png 与 strategy390.png|data 负责策略目录排序，协调者实际页面与键盘|原生下拉内保留原方向，补同键反向，手动顺序与置顶优先不变，缺值在末，切方向回第一页，选项完整可读|[第二批](SECOND-ACCEPTANCE.md) · 双向排序与分页通过，原生方向键操作未验收|
|04、81、02、05、84，UX-REPAIR L69–72、L77|A-LATE 模式行情、L-RETURN 交易库页码与返回，.data/site-repair-private/pattern.png、pgDesc2.png、backLib.png|协调者负责真实路径、集成和独立签核|延迟并切换账户，对照页面和请求，复盘返回后检查聚焦、列表和顺序|[第二批](SECOND-ACCEPTANCE.md) · 晚到隔离、队列返回通过，无来源复盘未验|
|04，UX-REPAIR L69–72，实测故障补充|A-LATE 重试读取行情，.data/site-repair-private/olderror.png、oldfiltered.png|协调者，沿用局部状态栏与次级按钮|1440、390、键盘，503 后仅重读本范围失败日线，草稿与筛选保留，成功后提示消失|[第二批](SECOND-ACCEPTANCE.md) · 仅失败批次重读与草稿局部通过|
|04、81，UX-REPAIR L69–72，实测白屏|C-CALENDAR 时间周期、分析、模式依赖提示，.data/site-repair-private/fullclock7fail.png、live7.png、newlateerror.png|order 负责 episode-timeline 和用例，协调者负责提示和完整浏览器，data 独立视觉|模拟未核实收盘时间，分析、交易记录可读，不推断是否收盘，依赖数据的周期禁用且有原因，区分暂时故障和日历缺口，核实后正常|[第二批](SECOND-ACCEPTANCE.md) · 历史时钟白屏已修复，正常时钟和异常提示局部通过|
|UX-P1-3，Wayfinder 18、README L63|H-LINK 首页分享、贡献模式与返回，.data/site-repair-private/final7homeready.png|log 负责 full-state 及还原测试，协调者浏览器，data 独立视觉|旧链接、正常与损坏会话、新窗口、刷新及返回，显式选择不被缓存替换，默认贡献记忆不重复编码，保留非默认记忆，策略地标不变|[第二批](SECOND-ACCEPTANCE.md) · 分享与返回局部通过|
|05、04，C-CALENDAR 复盘内反例|R-CALENDAR 行情遮罩、底栏与周期，.data/site-repair-private/v8calreview.png、q7review.png|order 负责复盘提示与测试，协调者负责 market-read 类型与集成，data 视觉|日历信息不足时仅提示受限原因、保留可编辑内容，不指向无效重试。正常行情、权限与临时失败分开，返回保留队列|[第二批](SECOND-ACCEPTANCE.md) · 周期限制、提示及返回局部通过|
|10，VIS-P1-2 与 full-cutover 503 反例|H-EMPTY 持仓空态、失败、重读，.data/site-repair-private/v9nohome.png|协调者，holdings.tsx 与实际请求，data 视觉|首次及连续失败保持“持仓暂不可用”，无伪持仓，重试后真实行恢复，加载和空结果分开|[第二批](SECOND-ACCEPTANCE.md) · 连续故障、专用提示与恢复局部通过|

## 第三批交易身份与顺序

触发为 07、02 未验反例。基线见[第二批](SECOND-ACCEPTANCE.md) v11，2026-12-29 17:24 UTC，本地 detached 5cf4baf80f。冻结 Chrome 159 100% DPR 1，1440×900、390×844，导航收拢，初始滚动零。局部验证不评分。证据在 .data/site-repair-private，均用独立隔离副本，无真实账户改名。预算 8 GB，保留 10 GB。

|需求与参考|元素、状态|责任与操作|验收|
|---|---|---|---|
|UX-P0-3 设计 L32、69 · final11home.png、v11accountlink.png|ID-H 首页下拉、持仓、详情、已选值|协调者实测四户、改名后标签和选中，重载，两宽，标记可辨且不泄漏原始后缀|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|UX-P0-3 设计 L69 · final11ins.png、final11lib.png|ID-L 交易库选择、成交、ID-A 分析标题与市场筛选|协调者逐一比对原键、请求与呈现，改一户不致其他户重排，账户身份不合并|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|UX-P0-2 设计 L72 · pgDesc2.png、q7before.png|O-TIE 成交翻页及排序、回合|协调者在真实同刻边界比对来源顺序、两方向与翻页后顺序，不能漏重|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|07、UX-P0-3 L32、69 · before12home0.png、before12home390.png、before12menu390.png|ID-H1 触发器、ID-H2 下拉已选/未选，数据读取及键盘焦点|log 负责 header-controls.tsx、对应测试与 full-mock.css，仅改显示。长名称优先保留完整代号、别名可省略，尾号同理。保留全称、键、选项顺序和切换，原高度与图标位置。协调者实测选前选后、刷新、菜单键盘和窄屏，data 复核|[第三批](THIRD-ACCEPTANCE.md) FAIL，待修复 → 限定通过|
|07、83，UX-P0-3 L69 · 同名与显式别名相同|ID-C 账户标记生成，参考 before12menu390.png、账号 A/B 名“示例”且 C 的别名等于 A 生成名|order 只改 account-display-labels.ts 和 review-queue.test.ts，保留独有别名和原 7 位格式，保序，只有冲突者换标记。协调者复算重排与跨页|[第三批](THIRD-ACCEPTANCE.md) FAIL，A/C 显示相同 → 限定通过|
|07、UX-P0-3 L32、69 · la12ins.png、la12trade.png、la12ins390.png、la12trade390.png|ID-L1、ID-A1 共享账户下拉原生控件，完整选项名和已选值|协调者负责 scope-control-primitives.tsx、library-scope-controls.tsx 与紧凑显示函数。保留 180px 宽和原生操作，完整代号，原值、可访问名、明细和标题不变。data 独立视觉|[第三批](THIRD-ACCEPTANCE.md) FAIL，末位不可见 → 限定通过|
|10、07，UX-P0-3 L69、VIS-P1-2 L76 · final11homeready.png、home390.png|ID-H3 持仓摘要、详情、持仓分页|协调者负责隔离别名与额外 5 笔买入，核对跨页行高、高度、焦点和明细身份。data 独立视觉|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|10、07 L69、76，hold121440start.png、hold12390start.png、hold12390last.png|ID-H3 证券代码与同名标记、ID-H4 上下页、焦点与页码|协调者修 holdings.tsx 与 homepage-preview.css，复用 full-home-integration。保持行高 48 和内容高度 424，收缩别名而非代号，禁用中不可二次触发。翻页时可访问页码，响应后仅在焦点还在分页区时回到可用按钮。data 复核|[第三批](THIRD-ACCEPTANCE.md) FAIL，窄屏缺 65px，失焦 → 限定通过|

### 第三批补充核对既有入口

|需求与参考|元素、状态|责任与操作|验收|
|---|---|---|---|
|05、UX-P1-2 L70，q7direct.png、q7review.png|R-DIRECT 来源缺失、无效 view、单独 episode 和 mode=queue|协调者只读追踪正式入口和真实新窗口，核对列表出口，禁止创建无来源空文档，不增加路由|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|09、原生键盘，v11keyb、v7st|S-KEY 中文首字与 Escape，排序名称、引用两类|协调者在相同空白原生 select 和应用对照 Chrome 键盘事件，独立于方向键与实体设备，不劫持键盘|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|06、VIS-P0-1 L76，v7odds1440、390、320，market-breakdown 与 ipo-breakdown 现状|C-GROUP 分组图、表格、极值、单边无赔率|协调者在 v13 用真实页面切页，逐组对照图表和坐标，缩窄范围查单边及极值，局部复用单测|[第三批](THIRD-ACCEPTANCE.md) 初验待验 → 限定通过|
|10、ID-H5 交易列移入，v13hold390start、v13hold390last，见[复核](reports/third-visual.md)|窄屏持仓标题旁“盈亏与复盘”、返回标的、行详情与复盘、分页|协调者整合 holdings.tsx 和 homepage-preview.css，保留局部滚动和原列，不动宽屏。320、390、横向溢出边界核对点击、键盘、模拟触摸、同名详情、返回。data 独立复核|[第三批](THIRD-ACCEPTANCE.md) FAIL，首屏缺入口 → 限定通过|
|06、VIS-P0-1 和 UX-REPAIR L32，chart131-1440-0、chart131-390-0、chart132-1440-0、chart132-390-0|C-GROUP 分组胜率及极端赔率点。总体写“有效样本胜率（含持平）”，另两页仍用“总胜率（含持平）”|order 只改 market-breakdown.tsx、ipo-breakdown.tsx 中两处名称，复用现有两者测试和 pattern-insights.test.tsx 验算极值。协调者实测三页，data 独立复核|[第三批](THIRD-ACCEPTANCE.md) 初验待修 → 限定通过|

## 第四批口径与故障验证

沿用[七维检查](ARCHITECTURE.md)和[前批结果](THIRD-ACCEPTANCE.md)。下列非界面项无设计图。负责人只在指定范围补必要测试和报告，变更产品先由协调者复核。协调者负责集成和独立样本。

|需求、元素及规格|负责人、文件和旅程|反例和独立预期|验收证据|
|---|---|---|---|
|83-CUR 币种，架构 C2、83 验收第 2 项|data，仅 app/lib/storage/{browser-state-export,sqlite-repositories,sqlite-store}.test.ts 与 reports/currency.md，浏览器旧数据导出、客户端、服务端元数据|沪深 CNY、HK HKD、US USD、显式原币不重写、未知拒绝猜测，隔离落库重读|[第四批](FOURTH-ACCEPTANCE.md)|
|83-SET 账户、运行、净额与收益率，架构 C3，UX-REPAIR L39–63|order，仅 app/lib/reviews/review-summary.test.ts、reports/domain-samples.md，真实范围筛选至阶段总结和模式资格|五回合、来源冲突、TradingView 与旧模拟运行、可信费用及无成本，独立核对键、金额与分母|[第四批](FOURTH-ACCEPTANCE.md)|
|87-LOG 日志，PERF-P0-2，问题 13 反例、架构 E|log，仅日志真实接收链路的只读核验、隔离合成样本及 reports/rotation.md，允许写 .data/site-repair-private/log16 下工具|查看轮转归属与受限诊断，区分真实历史、实测轮转及 24 小时估计，禁止碰既有日志和配置|[第四批](FOURTH-ACCEPTANCE.md)|
|85-TX、DB-P0-1/2/3、DB-P1-1/2，架构 D、原表第三批|协调者，隔离副本，目录快照、故障回滚、指针，锁与连接计划、空间回用、写入量|正常样本先行，注入失败前后按原指针、行数与一致性验证，禁止更换部署参数|[第四批](FOURTH-ACCEPTANCE.md)|
|84-NAV、86-CTRL、87-MEASURE，架构 C4/E、原表第三批与第四批|协调者，v15 既有入口，分析恢复、资料页、交易表、首页、静态资源及生产包，取第三批 final15ins/15lib/15home 和第二批同态截图为参考|受限存储、错误日期、冷暖与取消、滚动回焦、冲突选择器，按对应交互保留界面和请求证据|[第四批](FOURTH-ACCEPTANCE.md)|
|PERF-P1-2 OCR-MIME，原表 L179–194 以[原矩阵](../site-audit-wayfinder-20261229/DESIGN-COVERAGE.md)定位，v15 ocr16false/true、proxy16false/true|log，仅 proxy.ts 及必要的单一响应辅助文件、reports/ocr-mime.md。协调者构建实测。导入与记录→本地截图校对→停止，不确认导入|预览中 JSEP WASM 的 MIME 失配导致 2 次传输，单改类型后 1 次。限定已知资源 GET/HEAD，保留其余静态、重定向和缓存，正式及兼容链识别 AX 不变。不修改模型或依赖|[第四批](FOURTH-ACCEPTANCE.md)|
|84-RESTORE，UX-REPAIR L39–63，v15 ss16badDate、ss16readDenied、ss16missing，第二批 dates7|order，仅 app/components/insights/{analysis-session,review-summary-state,review-summary}.ts(x)、workspace/use-workspace-insights.ts 及对应测试、必要的 draftStore 透传、reports/session.md。协调者负责浏览器回归，data 独立视觉复核|自定义错误日期、损坏范围、禁用存储→无静默扩大、无误删草稿。失效时保留已知范围，引导选日期，阻断请求与保存，草稿有风险时说明限制。普通版面、原保存和回退不变|[第四批](FOURTH-ACCEPTANCE.md)|
|OCR-MIME 回归，v16 head16、ocr17 和原表 PERF-P1-2|log，proxy.ts 与 app/page.test.tsx、reports/ocr-mime.md。根查询、原型、生产 GET/HEAD 及缺文件|异步返回类型须在测试中等待，仅生产使用构建目录，开发不应读过期 dist，避免测试依赖现成发布物|[第四批](FOURTH-ACCEPTANCE.md)|
|87-REOPEN，UX-REPAIR L73 和 reports/rotation.md|协调者，隔离用例复用 deploy-native-runtime.mjs 的真实启动/停止及文件描述符。仅在自己的临时目录使用合成服务|运行中改名反例，停机归档后重启，核对增量只进入新文件。不得接触真实部署、替换既有日志或设定未经观测的自动清除周期|[第四批](FOURTH-ACCEPTANCE.md)|
|84-RESTORE-V，UX-REPAIR L39–63，第三批 final15ins、ss16badDate、ss16readDenied 和第二批 dates7|协调者负责会话恢复文案、提交渲染后才写暂存和集成，data 仅 reports/fourth-visual.md，直接对照 rec18* 和 final18ins，1440、749、390|日期不可用、存储故障提示、按钮、正常恢复无覆盖或横溢。只评视觉，协调者验请求、存储和焦点|[第四批](FOURTH-ACCEPTANCE.md)|
|84-LOCAL，UX-REPAIR L39–63，rec18quota、rec18denied390、rec18memory、final18ins|协调者，仅 review-summary.tsx 和同名模块样式。data 负责 reports/fourth-visual.md 独立比对。故障下滚到编辑、保存、刷新|页首提示滚出后，在撰写计价和保存位置仍可识别未暂存状态。不得覆盖冲突、失败和保存成功反馈。正常状态不变。390、749、1440|[第四批](FOURTH-ACCEPTANCE.md)|
|84-V 补验，UX-REPAIR L39–63、rec19denied、rec18disabled、dates7failC|协调者，v19 追加 390 顶部存储提示、有效空日期范围三宽和回焦。data 仅补 reports/fourth-visual.md 视觉结论。沿用预览和隔离库，不改产品|滚至页首实际看提示、合法日期无交易时入口、点击回焦。预算 0.15 GB，保留 10 GB|[第四批补充](FOURTH-ACCEPTANCE.md)|
