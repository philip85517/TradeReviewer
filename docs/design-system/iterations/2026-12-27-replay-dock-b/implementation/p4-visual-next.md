# 第四期追加独立视觉复核：22e / 21b / N01（tools）

## 范围与证据

本报告是非实现者的静态视觉复核，不是全站评分，也不代签功能、焦点或读屏验收。对照正式参考（`shared-name.png`、`closed.png`、`dock1080.png`、`notes1440.png`）和冻结要求 `.data/b-impl/frozen.md` 的 22d/e、21b、N01；直接查看以下实际渲染截图：

- 22e/N10：`.data/b-impl/p4/source/scoped/eModernId.png`、`eModern.png`、`eOtherId.png`、`eWideId.png`、`eWide.png`、`eNarrow.png`、`eHide.png`。
- N06：`dNonempty.png`、`dManage.png`、`tiny/a/checkFull.png`。
- N01：`navAnalysisChart.png` / `navAnalysisBack.png`、`navDataChart.png` / `navDataBack.png`、`navHomeChart.png` / `navHomeBack.png`、`navSettingsChart.png` / `navSettingsBack.png`、`navStrategyChart.png` / `navStrategyBack.png`、`homeReturned.png`。
- 21b/E07/N01 来源样本：`market/a/usQD.png`、`usReturned.png`，`link/p4/link/live21b/21b-both-pending.png`、`21b-pending-visible.png`、`21b-both-relinked.png`、`21b-confirm-current-round.png`、`21b-exit-relinked.png`，以及 `link/p4/link/live2/e07-invalid-target-cleared.png`、`e07-change-plan-adjustment.png`、`e07-reopen-after-reload.png`。

截图的 JSON 均为 `errors: []`；这是渲染证据，不等于业务链路成功。

## 独立视觉结论

|范围|所见|独立判定|
|---|---|---|
|22e / N10 来源条|`eModernId`、`eOtherId`、`eWideId` 中运行标识、TradingView 说明、报告净盈亏/收益率/持仓 K 线和本地事实行均可读；`eWideId`/`eWide` 在 1440 宽度右侧留有状态空间，主图未被来源条压住。`eNarrow`/`eHide` 收起后图高恢复，未再看到旧 `narrowModern` 那种焦点框压住 ID 上缘。|视觉 PASS（本组）；保留 N10 真实 B 路由/来源持久化未证的总体边界。|
|N06 非空与管理|`dNonempty` 的导入历史表、选中批次证据栏、覆盖期、成交数和状态分栏清楚；`dManage` 右侧抽屉中股票列表、分页和底部“查看导入记录”入口层级清晰，背景图被遮罩且没有穿透。|视觉 PASS（所见状态）；不等价于 N06 全量通过。|
|N06 `checkFull`|“当前股票数据 / 边界样本 ABXZ”模态的账户、行情检查、补充入口和已导入成交卡片层级明确；卡片连续向下延伸，最后一张在 900px 视口底部被截到，截图没有显示明确的滚动提示。|P2 可读性风险：完整数据依赖弹层内部滚动的证据尚不足；不判为主图遮挡阻断。|
|N01 应用导航|`nav*Chart`/`nav*Back` 各组在分析、数据、设置、策略、首页与复盘之间保持同一暗色层级；应用页左侧 72px 导航高亮明确，复盘页的顶栏/绘图栏/底栏仍完整。返回后的复盘图（含 `homeReturned`/`usReturned`）无残留抽屉或遮罩，图表标记和底栏未被导航页元素污染。|视觉 PASS（所见截图）；跨来源队列、滚动、取消离开和焦点往返仍不能由静态图升级为 N01 全量 PASS。|
|usQD / usReturned|`usQD` 的“目前未显示成交”事实行与空标记主图一致，没有伪造成交符号；`usReturned` 回到交易库后表格、选中行摘要和“进入复盘”入口分层清楚，未见回到错误标的的视觉残留。|视觉 PASS（样本）；不替代实际来源返回与回焦链路。|
|21b 失联/重连|`21b-both-pending` 顶部的“成交变更待核对”状态清楚且不遮挡 K 线；`21b-pending-visible`/`21b-both-relinked`/`21b-confirm-current-round`/`21b-exit-relinked` 的右栏宽度稳定，补充说明、人工归因勾选、确认按钮和已存状态可读，主图仍保留计划线和成交边界。|视觉部分通过；仍未证明真实 needs-confirmation 选择、保存重载和两条对象链的行为。|
|E07 比较关系|`e07-invalid-target-cleared` 与 `e07-change-plan-adjustment` 中比较计划/目标处于“未选择”时，右栏布局不乱、字段不溢出；`e07-reopen-after-reload` 恢复后计划线 180/175/160 和右栏内容可读。|保留 P1/P2 UX 缺口：失效目标被清空后，画面没有明确的“原目标已失效/请重新选择”解释性提示，用户只能从空选择框推断原因；与正式 E07 要求不完全一致。|

## 具体差异与阻断边界

1. 22e 的长 ID / 报告条已比旧 `narrowModern` 收敛：ID 不再被焦点框压上缘，来源三项与本地事实行分列，窄档展开/收起也没有覆盖 K 线或底部播放组。仅从截图不能确认点击命中区稳定、完整 ID 是否始终可复制或来源条是否真的在 B `#recall-room` 路由中。
2. `dManage` 的右栏在 1440px 下行卡、分页和底部历史入口均有足够间距；`dNonempty` 的历史表右侧证据栏让选中批次与表格对应关系可读。`checkFull` 的下方内容延至视口边缘，需补真实滚动/回退证据才能消除 P2 可读性风险。
3. N01 应用页与复盘页的宿主层级清楚，但截图只能证明“进入页/返回后所见画面”而不是来源专属返回、离开保护、队列和焦点往返。`usQD` 的空成交态是可读的边界提示，不证明市场数据重读或返回保护。
4. 21b 右栏的“成交集合已变化，当前标签需要确认归属”等提示在截图中可见，未发现覆盖主图、计划线或底栏的明显遮挡；但 E07 目标清空后的原因说明仍缺失，这是可直接从 `e07-invalid-target-cleared` / `e07-change-plan-adjustment` 看到的视觉信息层缺口。

## 未覆盖事项

本轮没有点击、Tab 正反向、Enter/Space、Esc、J/K、真实滚动、返回后重新加载或重复提交；没有验证真实键盘焦点环、焦点回入口、模态栈、物理触摸或实体读屏。AX/JSON 只能作为截图对应的辅助记录，未作为读屏验收。也没有重新启动服务、修改数据库、验证 N01 多来源业务链、N06 导入/检查写入、21b 重连持久化或 E07 真实版本/目标选择。

## 最终分项标记

- 22e/N10：视觉 PASS（长标识遮挡修复在所列最终截图中成立）；总体 N10 仍按现有覆盖记录保留未验证的真实 B 来源链边界。
- N06：视觉 PASS（非空历史/管理层次）；`checkFull` 末端滚动提示为 P2 风险，功能与嵌套焦点不代签。
- N01：视觉 PASS（所列来源页与回图无残留、层级一致）；全量来源、队列、取消保护、焦点回往仍 NOT VERIFIED。
- 21b：视觉部分通过，右栏可读且无主图遮挡；真实失联/重连选择与持久化不代签。
- E07：视觉部分通过，但失效目标被清空后的解释提示缺失，保留 P1/P2 UX 缺口及 NOT VERIFIED/partial 边界。
