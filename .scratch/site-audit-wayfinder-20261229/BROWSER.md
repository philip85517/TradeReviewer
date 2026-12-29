# 浏览器复核记录

**发现**　分析范围会联动，刷新后复位。成交和队列排序独立。空草稿 404 可正常打开并返回。数据页签实际上下移动 57 CSS px。以下为现状诊断，未对修复做验收。触发为[指定清单局部复核](DESIGN-COVERAGE.md)，按[控件标准](../../docs/agents/frontend-control-audit.md)检查。未收到排除项。无批准新稿，比较基准为现行组件、原文对应章节和现有测试约定，视觉差异标为设计待补，未推断代码违反已批准的新设计。

## 可比条件

2026-12-29 UTC，2c97/TradeReview，detached HEAD 与当前 release.fullcommit 同为 `5cf4baf80f065500808fecf97bf38e930212079b`。产品文件干净，使用 `20261229T090018Z-b8c4a093e7` 发布件的 dist 副本、同版模块和启动器。Node 26.0.0，SQLite 3.53.0。每次由受管 run-isolated-test.mjs 运行本地私有 session.sh，Node backup 从只读部署连接为该会话建立 WAL 一致副本，显式 `TRADEREVIEW_DB_PATH=$TRADEREVIEW_TEST_RESOURCE_ROOT/test.sqlite`。在会话目录执行 `./scripts/native-node.sh <release>/scripts/start-local.mjs --hostname 127.0.0.1 --port <port>`，两脚本使用绝对路径，HOME_SOURCE_SYNC 和 TRADEREVIEW_HOME_WORKER 均为 0。初始成交 1,931，首页发布 4、日表 137,088。默认实盘、全部账户、CNY 参考，全部市场、第一页，无额外选中，导航默认，具体栏目可有独立本币。

|会话与新开窗口取证区间|地址、PID、索引进程|用途和退出记录|
|---|---|---|
|A 13:25:35–13:26:43|http://127.0.0.1:60316 · 63284 · 关|[回退环境](../test-resource-results/f1be36fc-edaa-483d-9805-81abe0f3c72c.json)，含目录 409，不能代表就绪性能|
|B 13:27:21–13:31:33|http://127.0.0.1:60562 · 65411 · 开|[正常索引环境](../test-resource-results/818cc29e-342c-4df8-9d19-528ee57d2f99.json)，另有 fresh context 对照|

Chrome 159.0.8154.113 headless，Playwright Core 1.66.1，zh-CN，100%，DPR 1。默认 1440×900，首页另有 749×699 和 390×844，后两页另有 390×844，截图像素同 CSS 视口。初始 window 滚动 (0,0)，图点由内层容器滚入视野。截图、AX 和同名 JSON 在工作树私有目录 `.data/site-audit-private/`，未入库，含敏感资料请勿外传。299 份文件的清单 evidence.sha256 摘要为 `1272f578d5e996aa954177fc6bff523c7e8579606746303c3bedbb9945bc7abb`。以下以文件基名定位。URL 只列路径与参数名，省略账户及状态正文。相邻 -during 为点击后立即抓取，随后按画面及 AX 核对结果，观察等待约 0.55–3.6 s，定位操作超时 4.2 s，直达超时 15 s。没有逐帧动效或速度达标结论。

## 登记范围与结果

每个 ID 只登记下列单个目标操作。定位按路由、AX 名称、首个匹配及默认页。父级状态和源代码行见[界面研究](research/surface.md)。协调者执行和比对，surface 独立核对主旅程状态截图、AX、测试契约和网络，末段新补的图点空态、刻度坐标及口径弹窗由协调者追加。PASS/FAIL 只针对该行预期，诊断中仍有其他未验状态。每行未注明的刷新、写入、故障和取消分支均未验。

|ID 与前置|动作和期望|观察、证据及边界|状态|
|---|---|---|---|
|A01 /trades 逐笔|鼠标点成交日期，逆序并写入链接|fills → sort-during → sort → resort。首三日期从递增切为递减，fillOrder=desc，刷新保持，队列仍按最近成交|PASS|
|A02 降序表头|Enter 切回升序|resort → asc-during → asc，前 3 恢复递增，URL 移除方向参数|PASS|
|A03 /trades?view=data|鼠标点行情维护，明确全部标的|data → market-during → market，共 238 只，不受账户影响，筛选折叠|PASS|
|A04 行情页|鼠标点导入与记录，稳定页签位置、标清作用范围|market → imports-during → imports，筛选从 0 到 3，页签与下游标题均下移 57，导入仍是全局操作|FAIL|
|A05 导入页|鼠标点数据健康，展示当前范围|imports → health-during → health，当前账本与账户范围可见，未切换至空集|PASS|
|A06 健康页|鼠标点交易库索引，标明实际范围|health → index-during → index，实盘全部账户可见，仍留共享选择器，未触发重建|PASS|
|A07 /strategy|鼠标点我的实验，只暴露一个主区|strategy → experiments-during → experiments，DOM 两个 main，可见与 AX 均一个|PASS|
|A08 /trades?view=insights|鼠标点模式分析，图表在一屏内可读|summary → pattern-during → pattern → scatter，总体图 1204×1204 超视口，两表标题在文档流中，图点仍可见|FAIL|
|B01 /trades|鼠标点按标的浏览，出现分页标的|i-start → i-stock-during → i-stock，首批 100/234，mode 更新|PASS|
|B02 标的页|鼠标点按回合浏览，出现回合及队列|i-stock → i-episode-during → i-episode，首批 100/737，mode=queue，另见 A 的 review 直达|PASS|
|B03 回合页|鼠标点统计，呈现分布和累计趋势|i-episode → i-stats-during → i-stats，另见 ticks 与 tickSpans，图下已有未知说明|PASS|
|B04 统计页|鼠标点列表，回到成交|i-stats → i-list-during → i-list，tab 切回、方向升序|PASS|
|B05 列表|鼠标点开始复盘，打开工作区|i-list → workspace-during → workspace，recall GET 200，可访问名“返回交易库”，仅箭头可见|PASS|
|B06 工作区|鼠标点左上返回，恢复来源|workspace → back → back-reload，列表首三日期相同，刷新仍在列表，未编辑|PASS|
|B07 /home|鼠标点实盘账户，当前重名组可辨|h2 → accounts，重名组有不同后缀，未改账户绑定。Escape 后另开分析|PASS|
|B08 /home 期间净盈亏|聚焦后 Enter 打开口径|x-home → x-focus → x-click，整卡 315.25×86，原提示 opacity 0，出现口径详情对话框，Escape 关闭未单独取证|PASS|
|B09 标的汇总|鼠标点收益率，对应排序激活|y-stock → y-return-during → y-return，收益率降序 pressed，sort 更新，未核算全页顺序|PASS|
|B10 收益率排序|鼠标点净盈亏，切换激活项|y-return → y-net-during → y-net，净盈亏降序 pressed，收益率撤销，未核算全页金额|PASS|
|B11 模式总体点|聚焦后 Enter，进入复盘|y-focused → y-enter → y-esc，出现“返回分析”，Escape 保留工作区|PASS|
|B12 模式总体点|聚焦后 Space，空记录给可编辑草稿|k-pattern → k-dot → k-open，point 阶段 recall GET 404，摘要已就绪，尚未保存，无存储错误页|PASS|
|B13 空记录工作区|鼠标点返回分析，恢复原组|k-open → k-back，回到模式、同组、同点位置，未提交草稿|PASS|
|B14 分析共享账户|方向键切到首个单账户|narrowed 及 k-summary → k-down 仍为全部，原生弹层操作未可靠确认，不能以脚本赋值代替键盘通过|NOT VERIFIED|

**点击和按键覆盖**　A 登记 8，尝试 8/8，结果可判 8/8，执行 8/8，通过 6/8。B 登记 14，尝试 14/14，结果可判 13/14，执行 13/14，通过 13/13。登记不包含每个选项、每一行或所有断点。**状态和选项**另按本轮实际目标计，A 四种数据页签 4/4、成交方向 2/2，B 复盘来源 2/2，B 共享账户真实手动切换目标 0/1。触控模拟、物理触控、真机软键盘、键盘遍历、全量空态、存储失败、保存重进、重叠点及断点两侧均 NOT VERIFIED。非 UI 的数据库和构建检查无控件分母。

## 补充观察与反例

- **范围与金额**　B 的 x-summary → x-account → x-pattern → x-return → x-reload 使用 selectOption(index 1) 驱动原生选择器，仅作状态链佐证。13 个候选组缩至 3，默认 HK/HKD 切换为 CN-SH/CNY，范围 20 → 21，两个页签有效样本分别从 18、15 变为 14、14，切回保留，刷新恢复全部和默认组。初始 20 中有效数不同有资格理由，尚无错算证明。顶部参考币和局部原币并存，需显式标明。现有重名样本可辨不能保证未来新增、重排、别名冲突时也稳定。
- **空间**　A 的行情页签 x117 y82 宽61.2 高54，点导入后与稳定帧均为 y139，正文标题 x97 y137 → y194，宽1318 高64 → 70，window 未滚动。允许标题内容变化，建议页签和正文起始线保持，维护对象须常显。B 的总体 SVG x154 y1427.5，滚入后 y−255.5，点直径 72.2，线约 15.05 CSS px，overflow visible。上下超视口与图内永久裁切分开。统计图 0 和上刻度 y476.67、458.80，高均 16，间距约 1.87，未重叠。允许数据驱动轴变化，保留真实零线。A 的 home → medium → home390 和 library390、strategy390 只检形态，未见文档横溢，首页 72px 侧栏、交易库折行、策略双层导航仍占空间；749 仅首页。后续按[问题与设计路线](README.md)列出的同态和边界复验。
- **网络**　ins-requests 和 acct-requests 分别记录 A、B 的总结→模式，各 238 个不同请求键的 market-data GET 200，按发起时段各为 153+85、204+34，禁止跨会话累计或归到点击。B 的 indexed-requests 首屏目录 936,997 B，29 批 library-market POST 200，首批键各异，随后四次切换新增 0，复盘返回再刷新目录 932,710 B 和 30 批。目录长度为浏览器解码后 body。键比较使用方法、URL 与请求正文摘要，不能排除语义重复。A 的 lib-requests 有目录中止和 409，另走回退。读批次 POST 与写入分开。未测可交互分位、竞态覆盖、服务器锁等待。
- **安全**　额外抽查时 B 副本与只读部署连接对 executions、import_batches、trade_revisions 全行序列化排序后摘要一致，分别 1,931、224、11 行。为抽查时点的内容对照，无写入验收含义。最初试启因依赖解析失败而剔除，[会话](../test-resource-results/d4e5fa65-1825-4ff4-9159-7ffa762754ab.json)退出码未作为启动证据。三次均 removed=true，60316、60562 无监听，3022 原 PID 66356 仍在。磁盘 begin 13:21:44 剩余 115,171,782,656 B，end 13:31:47 剩余 114,060,095,488 B，增长 1,111,687,168 B，累计 11,753,213,952 B，未触发 GC，回收计数 0。此为整盘读数。
