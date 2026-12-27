# B 版逐项去向 · 现有 92 项

[设计](README.md) · [版本、证据和差异](REVIEW.md) · [状态约定](STATE.md) · [实施](PLAN.md) · [验收](ACCEPTANCE.md)

以原设计 ID 和当前工作区实施登记双向核对。每行第一列的编号回到原要求，「史」指向当时实施样本，第二列链接当前接线或核心逻辑。历史 PASS 已有重开记录。**本表只冻结设计范围，每行 B 产品状态均为 NOT VERIFIED。**

续 7 项，沿用原型主要交互。改 24 项，需要适配产品状态、纠正旧行为或调整入口。补 61 项，原型未完整覆盖，要接回原能力。分类按主要工作归一，不能用作完成率。每行所有子选项均在范围内。

每节的负责人、旅程、问题号和图例适用于节内每项。图例仅约束展示出来的状态，未展示的字段、异常和操作按逐行约定及原要求保留。shared 图仅引用局部。整页和端到端数据分别由集成负责人、数据负责人把关。每项按末列留动作、结果、边界证据，写操作另附重进及重载。

## N　导航与标的（10 项）

P2·宿主 · 交易库带筛选进入，核名、切换、维护并返回 · Q1/Q5 · [closed](reference/closed.png) / [shared-name](reference/shared-name.png) / [dock1080](reference/dock1080.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[N01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L21) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L18)|[来源返回与应用导航](../../../../app/components/workspace/workspace-recall-host.tsx)|续|保留来源专属返回和应用导航，先经过离开保护。区分交易库、策略、我的交易室、分析、数据及设置来源，保留首页和应用菜单|逐来源带筛选、队列、页码、展开、选中、滚动与焦点往返，取消离开留在原图|
|[N02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L22) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L19)|[图表标的搜索](../../../../app/components/chart/instrument-search-popover.tsx)|改|代码入口整合当前全名卡与切换搜索，精确代码优先|无结果、当前项、切换和取消，关闭后焦点返回|
|[N03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L23) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L20)|[打开／关闭股票列表](../../../../app/components/recall/recall-header.tsx)|补|顶部工具 → 股票列表，独立于本回合交易。保留遮罩、关闭键、Esc 及 Tab 循环|普通及原生全屏都能看见，焦点不穿透|
|[N04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L24) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L21)|[查找复盘股票、清除、筛选、上一页／下一页](../../../../app/components/workspace/workspace-episode-sidebar.tsx)|补|股票抽屉保留搜索、清除、筛选、分页及选中反馈。含仅待复盘、示例、最近回合|空结果清除恢复，越界不可点，切回原标的可取回草稿|
|[N05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L25) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L22)|[单标的更新、行情维护、批量更新与失败重试](../../../../app/components/recall/recall-header.tsx)|补|顶部工具 → 行情维护，保留单股更新、批量进度与失败项重试|重复请求受控，重试不换当前回合|
|[N06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L26) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L23)|[导入与数据管理、历史、检查／修复](../../../../app/components/recall/recall-data-check-action.tsx)|补|导航与数据内保留管理和导入历史，异常行直达检查和修复。含交易记录、TradingView 模拟 CSV、截图恢复及导入历史|按权限和已揭示范围传递目标，取消回原页，不对未来成交启动修复|
|[N07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L27) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L24)|[交易回合选择＋所属回合选择](../../../../app/components/recall/recall-decision-sidebar.tsx)|改|顶栏与左栏标题共用同一回合选择，保留所属回合入口。最近在前，保留原编号|多回合同标的切换双向一致，迟到响应不覆盖新回合|
|[N08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L28) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L25)|[展开／收起交易列表，专注／标准布局](../../../../app/components/recall/recall-workspace.tsx)|改|左下只切交易栏，标准与专注迁到顶部工具，互不联动|1174、1380 和三档基准窗原位点两次，路径、导航、偏好不变，焦点可找回|
|[N09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L29) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L26)|[进入／退出全屏](../../../../app/components/chart/use-fullscreen.ts)|续|顶栏独立全屏键，面板与对话框挂到当前全屏容器|Esc、拒绝全屏、弹层、恢复尺寸与焦点|
|[N10](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L30) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L27)|[模拟盘来源说明和运行标识](../../../../app/components/recall/recall-header.tsx)|补|模拟来源显示运行标识和说明，窄屏仍可点开查原始信息。含原日期及允许查看的净盈亏、收益率、持仓柱数|实盘无此项，模拟来源与本地计算分列|

## C　行情与图表（12 项）

P1·图表 · 切周期、密度、缩放、看标记与复位 · Q2/Q3/Q5 · [unseen](reference/unseen.png) / [freshBuy](reference/freshBuy.png) / [selected](reference/selected.png) / [long](reference/long.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[C01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L40) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L28)|[周期 15m、1h、4h、1D、1W](../../../../app/components/chart/chart-toolbar.tsx)|补|顶部周期菜单接回五档和禁用原因，保持同一观察时刻|重选无副作用，日内转日线不显示当天未来收盘|
|[C02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L41) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L29)|[行情详情](../../../../app/components/chart/market-data-popover.tsx)|补|行情详情可查来源、时段、覆盖和更新时刻|不把最后拉取时间当作市场截止|
|[C03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L42) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L30)|[读取中、无数据、局部缺失、拒绝、重新读取](../../../../app/components/recall/recall-workspace.tsx)|补|图内就地说明状态，按原因提供重读或数据检查，保留已知事实|重试成功恢复。无柱不伪造 K 线，不误报已到末尾|
|[C04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L43) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L31)|[十字线、OHLC、平移、缩放、时间轴和价格轴](../../../../app/components/chart/replay-chart.tsx)|续|光标、量价、拖图及轴操作随净图区重算，工具占用时不抢拖动|滚轮与拖动后读数对齐，同一柱十字线和轴标签一致|
|[C05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L44) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L32)|[适应全部](../../../../app/components/chart/replay-chart-viewport.ts)|补|图表工具中保留适应全部，与回到当前分开|重新定标只取已知高低点，回放截止和记录不变|
|[C06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L45) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L33)|[回到当前、密度、实际根数和比例提示](../../../../app/components/recall/use-recall-viewport.ts)|改|顶栏三档和回到当前，事实行报实数，侧栏只裁左侧历史|按主图预算逐档开合，测真实间距、价格比例、末柱与少历史|
|[C07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L46) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L34)|[网格、成交量、成交标记、持仓均价／成本线](../../../../app/components/chart/chart-settings-popover.tsx)|补|顶栏直达量区，图表设置保留网格、标记、成本线及偏好|偏好重载、保存失败。隐藏标记不影响停播或事实记录|
|[C08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L47) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L35)|[成交符号与定位](../../../../app/components/chart/replay-execution-markers.ts)|续|买卖对准交易柱，盘中无完整柱以事实行承接|真实时间与所在交易时段、节假日及仅日期逐例核对，缺行情不吸附错误日期|
|[C09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L48) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L36)|[选中成交、同柱多笔、关闭弹层](../../../../app/components/recall/use-recall-working-graph.ts)|改|点标记先看明细，再按可见 ID 定位，查看记录另开右栏|只选目标执行边界，Esc 关明细，不误进后续成交或覆盖草稿|
|[C10](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L49) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L37)|[最近成交与行情截止分列](../../../../app/components/recall/recall-workspace.tsx)|改|事实行分列回放至与成交至，明确市场、精度和未完成柱|图内与状态栏、明细、辅助名称一致，不能拿收盘时间代替成交时刻|
|[C11](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L50) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L38)|[涨跌配色与同步](../../../../app/components/chart/chart-settings-sync.ts)|补|复用原设置及同步提示，买卖字样独立于红绿|切换、刷新、同步失败复核，涨跌与买卖语义独立|
|[C12](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L51) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L39)|[均线开关和 MA5/20/60](../../../../app/components/chart/replay-chart-indicators.ts)|补|保留均线总开关和在用参数，图例与可见柱同步|只用已知柱，切周期重算，5/20/60 各在缺样本时不补线|

## D　绘图与编辑（9 项）

P4·绘图 · 选工具、绘制、修改、撤销、跨视图重读 · Q6 · [draw](reference/draw.png) / [draw-open](reference/draw-open.png) / [shared-line](reference/shared-line.png) / [shared-edit](reference/shared-edit.png) / [shared-layers](reference/shared-layers.png) / [shared-corner](reference/shared-corner.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[D01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L61) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L40)|[选择、十字光标、平移、移动和编辑对象](../../../../app/components/chart/drawing-canvas.tsx)|改|左栏选择态与空白拖图区分，拖动隐藏编辑条，松手就地恢复|取消回原图形，无意外推进|
|[D02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L62) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L41)|[直达选择、文字、趋势、水平、通道、做多](../../../../app/components/chart/drawing-toolbar.tsx)|改|保留六个直达工具，趋势线可两点或拖画，测量留在更多|逐种画完、重选、拖动、取消，缩放后锚点不漂|
|[D03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L63) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L42)|[更多七项，含区间测量](../../../../app/components/chart/drawing-toolbar.tsx)|补|更多七项逐一接入原几何逻辑，名称见 Q6，关闭回原键|逐个选用，选中态、控制点、方向、退出与重载对应|
|[D04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L64) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L43)|[自由文字多条、位置与样式](../../../../app/components/chart/drawing-canvas.tsx)|改|就地编辑支持跟随或固定、字号、颜色、宽度及背景，不裁控件|两条独立文字跨周期重开，五控件齐全，原有长文不截断|
|[D05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L65) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L44)|[撤销、重做、清空](../../../../app/components/recall/use-recall-drawings.ts)|续|左栏撤销重做及确认清空，单次连续移动仅一条历史|空栈禁用，撤销只影响当前图，不删除快照|
|[D06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L66) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L45)|[锁定全部、逐图层显隐与锁定](../../../../app/components/chart/drawing-layers-panel.tsx)|改|临时隐藏和锁定全部独立，保留逐层状态和解锁|锁后不能拖改。恢复整体显示仍保留单层偏好|
|[D07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L67) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L46)|[图层管理](../../../../app/components/chart/drawing-layers-panel.tsx)|改|图层支持选中、改名、排序、删除，Esc 和外点仅关当前层。含空态|顺序影响遮挡，首末项禁用，隐藏未来图形连同名称|
|[D08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L68) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L47)|[计划价格显示、适应计划价、拖线与精确编辑](../../../../app/components/chart/replay-chart-plan-lines.ts)|补|保留计划线显隐、适应及拖动，右栏精确值双向联动。点线定位字段，Esc 复原，持仓走修订|入场、止损、止盈分别验证双向数值、非法回滚、锁定和只读|
|[D09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L69) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L48)|[跨周期、阶段、全局与决策图形](../../../../app/components/recall/use-recall-drawings.ts)|补|保存原时间价格或屏幕坐标及归属，重算可见图层和命中区|跨阶段、回退、切回与刷新后只恢复可见且归属正确的对象|

## R　回放与阶段（10 项）

P1·回放 · 从首笔前走到退出，回退、再进、看历史并返回 · Q2/Q3 · [unseen](reference/unseen.png) / [freshBuy](reference/freshBuy.png) / [freshBack](reference/freshBack.png) / [reveal](reference/reveal.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[R01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L79) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L49)|[入场前、持仓过程、事后复盘](../../../../app/components/recall/use-recall-phase.ts)|改|事实行阶段入口与写复盘同源，恢复阶段上下文|三阶段逐个离开再入，恢复原边界与对象，失效有解释|
|[R02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L80) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L50)|[上一根、下一根 K 线](../../../../app/components/recall/use-recall-playback.ts)|改|固定前后键，跨成交时只改事实行和图面，禁用仍占位|跨首笔原位连退五次，核实际柱数、日期及回退再进，另测无行情与休市|
|[R03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L81) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L51)|[播放、暂停、遇成交或末根停止](../../../../app/components/recall/use-recall-playback.ts)|续|中键播放或暂停，遇新成交、缺数据阻断或末根停|同柱多笔停一次，暂停后等两个节拍无越界|
|[R04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L82) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L52)|[下一笔决策、上一笔决策](../../../../app/components/recall/use-recall-playback.ts)|改|中组末键下一笔决策及 J/K，定位到目标首次成交，保留上一项|单决策多笔、同日不同决策、缺柱、首末边界均核对|
|[R05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L83) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L53)|[回到买入前／卖出前／入场前](../../../../app/components/recall/recall-replay-footer.tsx)|改|左侧回到起点，按首笔方向补充解释，恢复前置阶段|恢复入场前上下文，保留已看后续信息，不清空记录|
|[R06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L84) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L54)|[完整历史、返回回放](../../../../app/components/recall/use-recall-playback.ts)|补|底部更多进完整历史，左侧明确返回回放，临时只读|还原原周期、焦点、视口及两个截止，期间不可留存或完成|
|[R07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L85) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L55)|[退出记录、揭示完整历史并评价退出](../../../../app/components/recall/recall-exit-evaluations.tsx)|补|退出记录提供揭示并评价，确认后进入事后，禁止自动完成|部分卖出、开空、最终退出三例结果不同|
|[R08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L86) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L56)|[快捷键说明、打开与关闭](../../../../app/components/recall/use-recall-shortcuts.ts)|补|保留问号和底部操作说明，同步列出新旧键位及适用情境|读屏名称、焦点回入口，弹层内不推进|
|[R09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L87) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L57)|[键盘保护和绘图快捷键](../../../../app/components/recall/use-recall-shortcuts.ts)|改|输入法、编辑器及模态优先，保留方向键、空格、T、撤销重做和 Esc|编辑时空格不播放，焦点离开后恢复。绘图箭头不能同时走柱|
|[R10](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L88) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L58)|[速度与 R 开合记录栏](../../../../app/components/recall/recall-replay-footer.tsx)|续|倍速 0.5×、1×、2× 单选，R 等同写复盘开合|切速不补跑，输入中 R 只输入，关闭回原入口|

## G　交易与归属（6 项）

P2·侧栏 · 查长列表、定位与切换记录，拆合后重读 · Q5/Q4 · [empty](reference/empty.png) / [single](reference/single.png) / [two](reference/two.png) / [long](reference/long.png) / [scroll](reference/scroll.png) / [selected](reference/selected.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[G01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L98) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L59)|[独立交易列表](../../../../app/components/recall/recall-decision-sidebar.tsx)|改|左栏回合区保留独立交易的方向、来源和状态，按权限显示|买前检查标题、列表、提示及无障碍树，回退后无泄漏|
|[G02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L99) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L60)|[全局总结、决策行、记录数量和缺行情](../../../../app/components/recall/recall-decision-sidebar.tsx)|改|决策记录含全局、展开本回合记录、数量、缺行情和选择反馈|全局与决策各写一条，切回无串写，缺行情有解释|
|[G03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L100) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L61)|[合并所选决策](../../../../app/components/recall/recall-decision-sidebar.tsx)|补|多选合并移入对话框，注明归属影响、禁用原因及确认。至少两项才可合并|不全可见或快照编辑时不可执行，合并后归属能重读|
|[G04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L101) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L62)|[拆分当前决策](../../../../app/components/recall/use-recall-split.ts)|补|拆分对话框逐笔分组与校验，按原规则处理历史引用。首组号只读，其余可编号，多选成交和快照|漏分、重分、空组、编号冲突不提交，取消无变化|
|[G05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L102) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L63)|[计划栏开合、本回合记录展开与更多浮层](../../../../app/components/recall/recall-panel-state.ts)|改|右栏、左栏展开状态、底部菜单分开管理，窄屏侧栏互换|按键与点击一致，开栏推进、关栏成交都不改变开合|
|[G06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L103) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L64)|[归属与进度分离](../../../../app/components/recall/use-recall-working-graph.ts)|改|明示正在写给谁，推进更新事实，显式切换才换对象|可见成交 A 与编写对象 B 同屏，写回仍属于 B，回退隐藏不可见对象信息|

## P　计划与策略（12 项）

P3·记录 · 写入场依据、修订、切换策略版本再打开 · Q3/Q4 · [notes1440](reference/notes1440.png) / [shared-written](reference/shared-written.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[P01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L113) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L65)|[计划入场、初始止损、止盈目标](../../../../app/components/recall/recall-plan-sidebar.tsx)|补|写复盘 → 入场计划，保留三价与字段级错误|空、零、非法方向与合法值分别核对，错误定位原字段|
|[P02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L114) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L66)|[数量、名义金额、仓位比例三种主输入](../../../../app/components/recall/use-recall-plan.ts)|补|数量、金额、比例切主输入，另两项仅派生|三种输入往返，核对换算、舍入与空值|
|[P03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L115) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L67)|[方向和单位](../../../../app/components/recall/recall-plan-sidebar.tsx)|补|明确多空、数量与价格单位，待定保留空|做空风险方向正确，未选不擅自按多头推算|
|[P04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L116) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L68)|[币种、原始／复权价格口径](../../../../app/components/recall/recall-plan-sidebar.tsx)|补|与金额同组显示币种与口径，冲突阻止换算。报价币种只读，非原始口径隐藏计划线并解释|只读值不可改，不跨口径硬算|
|[P05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L117) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L69)|[参考资金、币种、时点、数量步长](../../../../app/components/recall/recall-plan-sidebar.tsx)|补|资金依据保留时点、币种、步长和输入约束|异币种、无时点、非整步长、超预算各有反馈|
|[P06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L118) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L70)|[计划派生指标与完整值](../../../../app/components/recall/recall-plan-sidebar.tsx)|补|展示仓位、名义金额、风险及收益风险比，完整精度可展开。含目标收益和止损风险|逐项手算对照，窄栏可看全值，未知与零分开|
|[P07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L119) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L71)|[完整原计划、计划来源、已留存只读和补记](../../../../app/components/recall/recall-stage-panels.tsx)|补|原始计划卡保留来源、锁定原因和补记标识|旧快照重开时值不受后来的修订影响|
|[P08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L120) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L72)|[计划版本链、查看原版与修订、重新关联](../../../../app/components/recall/recall-plan-revisions.tsx)|补|版本区可查原版、各次修订、关联关系及重连|切链不串值，未关联不能修订|
|[P09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L121) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L73)|[修订理由、调整持仓计划、输入纠错](../../../../app/components/recall/recall-plan-revisions.tsx)|补|修订入口区分持仓调整与纠错，保留理由及失败草稿。调整保留初始风险分母，纠错追加基准再确认|空理由受阻，旧版本不改，失败保留输入|
|[P10](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L122) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L74)|[固定风险预算](../../../../app/components/recall/recall-plan-sidebar.tsx)|补|固定预算单列并保留依据，和实际承担风险分列。含预算金额、币种、当前建仓或整回合、来源与生效截止|预算与价格风险 R 可区分，缺依据不凑分母|
|[P11](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L123) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L75)|[关联／不关联策略，版本选择](../../../../app/components/recall/recall-strategy-binding.tsx)|补|策略区保留无关联选项、选择版本与冻结依据。含归档与不可用状态|加载失败不丢绑定，修改最新策略不改旧依据|
|[P12](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L124) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L76)|[入场、风控前置规则](../../../../app/components/recall/recall-strategy-binding.tsx)|补|入场与风险条目按绑定版本逐项呈现，不替用户判断|无规则、部分停用、切换规则版本逐项复核|

## E　统计与评价（11 项）

P3·记录 · 按进度查持仓、选退出、评估和核对引用 · Q3/Q4 · [notes1440](reference/notes1440.png) / [shared-written](reference/shared-written.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[E01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L134) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L77)|[统计开关与关闭](../../../../app/components/recall/recall-header.tsx)|补|顶部工具 → 统计，保留可关闭视图与返回焦点|推进、回退、切标的后按已知事实更新|
|[E02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L135) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L78)|[当前持仓与完整摘要](../../../../app/components/recall/recall-actual-metrics.tsx)|补|左栏仅给已知净仓，持仓摘要保留当前和完整两种范围|多空、加减、剩余和浮动随成交变更，未揭示不提前展示|
|[E03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L136) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L79)|[费用、偏差与退出明细](../../../../app/components/recall/recall-actual-metrics.tsx)|补|统计详情保留费用、计划偏差、退出逐笔明细和缺值解释。含毛净结果、拆分、币种及 R|用有费用、无费用、缺口径、部分退出样本核对精度和未知值|
|[E04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L137) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L80)|[回合人工标签](../../../../app/components/recall/recall-manual-evaluations.tsx)|补|全局总结保留人工回合标签、修改及已存依据。按仓位、入场和判断评定，成交变更重新确认|无自动盈亏归因，原留存只读，变更后确认可重读|
|[E05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L138) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L81)|[选择退出决策及评价](../../../../app/components/recall/recall-exit-evaluations.tsx)|补|退出评价内显式选决策，切换先处理未保存内容。含数量、笔数、加权均价、覆盖、多选标签、是否过早和执行情况|多次退出逐笔保存，切换不互相覆盖|
|[E06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L139) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L82)|[退出原因与其他说明](../../../../app/components/recall/recall-exit-evaluations.tsx)|补|原因选其他时展开说明，显示计数与校验。保留计划内分批、结构失效、风险收缩、情绪、资金需求、其他|其他说明必填，500 字边界核验，无效输入不假报保存|
|[E07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L140) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L83)|[比较计划与目标](../../../../app/components/recall/recall-exit-evaluations.tsx)|补|选择比较的计划版本与目标，异常关联可处理|换版本清掉失效目标，旧关联异常有提示|
|[E08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L141) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L84)|[关联图上证据与变化提示](../../../../app/components/recall/recall-exit-evaluations.tsx)|补|可选图上证据并揭示引用变化或失效，保留原依据。含图上文字修订和快照|缺失、修订变化、删除仍可见原引用，保留待处理信息|
|[E09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L142) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L85)|[重新关联退出评价、选择当前采用版本](../../../../app/components/recall/recall-exit-evaluations.tsx)|补|展示历史评价、重连和当前采用标记|未采用记录不丢失，重开仍为所选版本|
|[E10](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L143) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L86)|[策略退出纪律评价](../../../../app/components/recall/recall-strategy-binding.tsx)|补|评价区逐条核对退出规则，保留原策略版本。保留未评、严格遵循、计划外偏离、无原计划|实际盈亏不能自动定性，冻结版本可核对|
|[E11](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L144) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L87)|[三阶段图上文字与结构化记录](../../../../app/components/recall/recall-stage-panels.tsx)|改|三阶段问题保留图上文字及结构化表单，另接原型独立笔记，先核存储|开合不丢内容，回退按边界隐藏，重载不能依赖页面内存|

## S　快照与完成（9 项）

P5·留存 · 存、查、改、撤销、选图、完成与核对 · Q4 · [shared-saved](reference/shared-saved.png) / [shared-more](reference/shared-more.png) / [shared-picks](reference/shared-picks.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[S01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L154) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L88)|[留存当前快照、本笔数量和反馈](../../../../app/components/recall/use-recall-snapshot-capture.ts)|改|保存快照写入当前对象，成功回执直达该份，已存可查数量|同笔可多份，恢复后图、阶段、视口、时间与版本一致|
|[S02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L155) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L89)|[截图准备、视野确认、缺行情与裁切](../../../../app/components/recall/recall-isolated-capture.tsx)|补|保存前核对可见范围、图文裁切与校验，单独捕获稳定图|取消不新增，修正再留存，核验真实图片和元数据|
|[S03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L156) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L90)|[阶段快照、全部记录与快照](../../../../app/components/recall/use-recall-snapshot-list.ts)|改|已存面板按阶段和全部查看，归属、缺失、预览与操作同屏|零份、多份、回退后数量和内容一致，不能从缩略图偷看|
|[S04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L157) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L91)|[编辑、更新此快照、返回工作图](../../../../app/components/recall/use-recall-snapshot-edit.ts)|补|编辑隔离留存，底栏原位更新或返回，保留工作图|更新失败不丢编辑。放弃返回旧图，原周期和进度恢复|
|[S05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L158) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L92)|[删除快照与撤销删除](../../../../app/components/recall/use-recall-snapshot-list.ts)|补|快照行删除，反馈处撤销，展示受影响的引用|撤销恢复原归属及引用，缺代表图和证据指向得以识别|
|[S06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L159) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L93)|[三阶段代表图](../../../../app/components/recall/recall-storyboard.tsx)|补|底部更多 → 选择总结用图，保留版本、自动推荐与手选替换|未完成无正式，旧版、缺图、失效选择与自动推荐各可分辨|
|[S07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L160) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L94)|[完成预览及缺项定位](../../../../app/components/recall/recall-workspace.tsx)|补|完成预览列障碍并可回到对应决策、补图、处理变更|隐藏决策不提前披露，解除阻断后再检查全部条件|
|[S08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L161) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L95)|[保存并完成回合复盘](../../../../app/components/recall/use-recall-completion.ts)|补|完成本次复盘需明确提交，捕获独立全局图并确认版本|连续点击仅一次。核对正式版、库中状态、重新进入及上次版本替换|
|[S09](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L162) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L96)|[核对保存结果、重试保存原版本](../../../../app/components/recall/recall-completion-reconcile.ts)|补|结果不明固定显示核对入口，经核对后允许重发原版本|断开后服务端已完成／未完成两例，不覆盖新编辑或重复留存|

## X　导出（5 项）

P5·留存 · 确认范围、预览、排序、输出并核对产物 · Q4 · [closed](reference/closed.png) / [shared-tools](reference/shared-tools.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[X01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L172) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L97)|[导出已留存内容、继续或取消](../../../../app/components/recall-export/recall-export-dialog.tsx)|补|顶部工具 → 导出，先说明范围及后续信息风险|取消不标记，继续不移动当前回放，打开时暂停|
|[X02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L173) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L98)|[当前草稿／上次完成版本](../../../../app/components/recall-export/recall-export-dialog.tsx)|补|保留草稿与上次完成的日期、范围及未留存提示|只用所选版留存原图，未完成不可选上次版本|
|[X03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L174) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L99)|[预览、查看快照明细、排序](../../../../app/components/recall-export/recall-export-dialog.tsx)|补|预览明细和警告，保留图文拖动排序及版本隔离|拖动后按原范围重开，文件顺序一致。只读版本不被覆盖|
|[X04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L175) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L100)|[ZIP 与导出到本地目录](../../../../app/components/recall-export/recall-export-dialog.tsx)|补|两个输出入口，不支持目录时提供 ZIP，区分取消与部分成功|解包对照图文清单与实际文件，取消不报完成，部分失败报数量|
|[X05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L176) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L101)|[总结表版本、下载 PPTX](../../../../app/components/recall-export/recall-export-dialog.tsx)|补|总结表选择版本和代表图，保留生成锁、失败重试与下载|查实际页、版本及缺图警告，失败可重试，不能以开始下载代替文件通过|

## F　异常与恢复（8 项）

P0–P5·数据 · 各阶段注入故障，恢复后核对原记录与版本 · Q1–Q6 · [closed](reference/closed.png) / [notes1440](reference/notes1440.png) / [shared-more](reference/shared-more.png)

|ID 与历史|现有功能与源码|类型|B 版入口和行为|独立核对的结果或边界|
|---|---|---|---|---|
|[F01](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L186) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L102)|[会话加载、空态、失败、恢复](../../../../app/components/recall/use-recall-session.ts)|补|加载、空态、失败重试均在原回合，有效会话恢复工作图|快速切换不闪旧值，空数据、加载失败有可执行出口|
|[F02](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L187) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L103)|[草稿保存和复盘状态保存](../../../../app/components/recall/use-recall-persistence.ts)|补|事实行归并展示，详情分草稿与复盘状态两条写入和重试|各注入一次 503，对照服务端旧值，重试、离开、重进、刷新再读|
|[F03](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L188) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L104)|[冲突与重新载入](../../../../app/components/recall/recall-header.tsx)|补|保留冲突原文、重新加载和取消，重载前明确本地影响|双窗口版本冲突、迟到响应与取消后继续编辑|
|[F04](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L189) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L105)|[输入校验、未保存离开、刷新保护](../../../../app/components/recall/use-recall-confirmation.tsx)|补|保留校验、切换阻断、刷新保护和原字段聚焦|失败不得静默离开，取消保留焦点和原对象，原生离开保护单测|
|[F05](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L190) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L106)|[交易摘要读取与事实不符](../../../../app/components/recall/use-evidence-summary.ts)|补|摘要与交易事实不符单独解释，保留重新核对路径|过期事实不通过普通重试掩盖，数量不符时阻断错误结论|
|[F06](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L191) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L107)|[导入变更核对](../../../../app/components/recall/recall-data-check-action.tsx)|补|导入变更指向核对，隐藏无权提前查看的项与数量|部分解决时不可完成。揭示前只报待处理，不公开未来数量|
|[F07](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L192) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L108)|[无归属快照和阶段图文](../../../../app/components/recall/recall-workspace.tsx)|补|记录修复中可处理无归属快照和阶段图文，修复前不丢内容|改归属后文字、观察边界保留，失败可重试，无静默丢弃|
|[F08](../2026-12-26-replay-chart-space/plan-a/DESIGN-COVERAGE.md#L193) [史](../../../../.scratch/a-impl/DESIGN-COVERAGE.md#L109)|[通知、关闭提示与确认弹层](../../../../app/components/recall/recall-notices.tsx)|改|提示移出居中布局，详情能定位，确认返回原入口，关闭不等于解决|关提示不消除阻断，读屏和键盘可定位操作，弹层不触发底图快捷键|

## B 原型元素与额外验收

对照[原型结构](../../../../.scratch/replay-dock-b/index.html)与[B1–B4](../../../../.scratch/replay-dock-b/DESIGN-COVERAGE.md)。沿用原型元素名方便找到参照，产品无需复制 DOM 名称。这些是前述 ID 的新增约束，分母仍为 92。每行状态均为 NOT VERIFIED。数值见[验收表](ACCEPTANCE.md)。

|原型区域和元素|现有链路|负责人和设计|独立证据|
|---|---|---|---|
|顶部 symbol、回合、周期|N01–07、C01|P2 宿主，Q1，保留来源返回与真切换|[核名](reference/shared-name.png)，聚焦、输入、取消前后同回合|
|ma、volume、density、home、keys、full|C04–07、C12、R08、N09|P1 图表、P2 宿主，Q2，保留键盘帮助图标，空间不足移入操作说明|[顶栏](reference/closed.png)，密度三档、全屏进出与原焦点|
|phase、date、cut、seen、metrics|R01、C10、G06、F02|P1 回放，Q3，事实、观察经历和同步状态分开|[买入](reference/freshBuy.png) → [退回](reference/freshBack.png)，核两个截止|
|B1 origin、trades、collapse|N08、R09、G05|P2 侧栏，Q5，固定触发器，L、Esc、反向、减弱动效|[展开](reference/in110.png)、[收起](reference/out45.png)，完整轨迹与焦点链|
|B2 ledger、ledgerBody、actual、simulate、rows、summary|G01–06、C08–10|P2 侧栏，Q5，替换演示分段，保留固定首尾和日期分组|[长列表](reference/long.png) → [滚动](reference/scroll.png) → [定位](reference/selected.png)，核 ID 和持仓|
|B3 desk、pane、canvas、legend、ohlc、averages、marks|C01–12、R02–04|P1 图表，Q2/Q3/Q5，净宽动态变化，价格与时间同锚|[窄窗](reference/dock1080.png)、[中窗](reference/dock1280.png)，同柱量价及标记中心|
|B3 reset、mode、buttons、prev、play、next、speed、nextDeal|R01–10|P1 回放，Q2/Q3，回起点、播放状态与决策导航分开|[首笔前](reference/unseen.png)、[已揭示](reference/reveal.png)，轨迹与逐根结果|
|B3 records、record、notes|G05–06、P01–12、E01–11|P3 记录，Q3/Q4，R、三阶段笔记与计划互不覆盖|[记录](reference/notes1440.png)，隔离库重进重载，图上文字另核|
|tools、layer|D01–09、R09|P4 绘图，Q6，H/P/T、删除、线型和编辑条|[绘制](reference/draw.png) → [编辑](reference/draw-open.png)，跨栏、撤销和帧时间|
|capture、saved、more|S01–09、X01–05、R06–08|P5 留存，Q4，存、查、完成、帮助，导出在顶部|[已存](reference/shared-saved.png)、[更多](reference/shared-more.png)，核实际文件和已保存版本|
|pop、tip、toast、dialog|N02、R08、S01、F01–08|P1 集成、P5 数据，Q1/Q4/Q6，弹层互斥、反馈、确认、还焦|[选图](reference/shared-picks.png)，测可见焦点、误触、阻断与重试|
|B4 整页独立对照|以上全部|P6 未参与实现的复核人，对照 Q1–Q6|同视口参考与实际成对留图，含六帧、边界宽度与失败复验|
