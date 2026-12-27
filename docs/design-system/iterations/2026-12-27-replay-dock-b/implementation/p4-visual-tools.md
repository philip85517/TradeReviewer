# 第四期 N05 / N06 / F08 / N10 独立视觉复核（tools）

复核人：view4（非实现者）。触发范围为 `DESIGN-COVERAGE.md` 的 22c、23d、23c，以及 N05、N06、F08、N10。只读正式规范、`shared-name` / `dock1080` / `closed` 参考和指定截图；未启动服务，未修改产品代码，也未结束磁盘轮次。

## 证据与视口

- N10 来源条：`.data/b-impl/p4/source/scoped/runNarrow.png`、`csv4.png`、`fixLegacyId.png`、`fixLegacyJ.png`、`fixLegacyK.png`、`narrowModern.png`、`narrowOther.png`（1080×800）；`wideModern.png`、`wideReport.png`、`wideEarly.png`（1440×900）。
- N05 行情维护：`.data/b-impl/p4/tiny/a/allResult.png`、`lastAllResult.png`、`lastRetryStart.png`、`lastRetryResult.png`、`lastQueue.png`（1440×900）。
- N06 / F08 数据管理和弹层：`.data/b-impl/p4/tiny/a/fixHistory.png`、`fixHistoryBack.png`、`fixStockChild.png`、`fixStockParent.png`、`modalData.png`、`modalCheckBack.png`，以及 `.data/b-impl/p4/market/a/modalCancel.png`、`modalExport.png`、`modalBack.png`（1440×900）。
- 参照：`docs/design-system/iterations/2026-12-27-replay-dock-b/reference/shared-name.png`、`dock1080.png`、`closed.png`，以及 22c/23c/23d 正式条款。图像以实际渲染为主；JSON/AX 只用于核对截图名称和边界，不代替视觉或读屏验收。

## 独立结论

|分项|视觉结论|状态与阻断证据|
|---|---|---|
|N05 行情维护、统计、重试|`lastAllResult` / `lastRetryResult` 已显示“已处理 2/2、完整可用 0、部分可用 1、失败 1”，按钮文字为“重试未更新成功的行情（2）”；`lastRetryStart` 进行中按钮显示“正在更新行情…”，没有把进行中误称为“全部”。列表卡片、抽屉边界和回到主图后的 `lastQueue` 均无遮挡，主图和底栏仍可读。|**视觉通过**（只代表这些画面的视觉状态）。重复请求、防重、原回合不变仍不能由静态图确认；沿用主控的上游离线事实，不宣称更新成功。|
|N10 模拟来源条|1440 档 `wideModern` / `wideReport` / `wideEarly` 的来源信息独占顶部行，右侧状态有余量，报告净盈亏、收益率、持仓 K 线与“仅供对照，不计入本地盈亏”分列，未压住主图。1080 档 `runNarrow`、`fixLegacyId/J/K`、`csv4` 仍能看到原日期／回放截止、运行标识或报告字段，图表标记和底栏没有被来源条遮掉；`csv4` 的报告行把图表起点推到约 y=199，底部说明贴近视口下缘但尚未截断。|**视觉部分通过，N10 整项仍 NOT VERIFIED**。`narrowModern` / `narrowOther` 展开运行标识时，深色提示层压在来源行边界上，长 ID 落在下一行上沿，和报告字段发生竞争，窄档可读性为 P2（见这两张图）。更关键的是截图没有证明“模拟 CSV → 正式 B `#recall-room`”的真实入口、原始报告/运行配对和返回链；`implementation/p4-source.md` 已明确撤销旧练习播放器的 N10 PASS，不能以本组静态图补齐该阻断。|
|N06 管理、历史、检查返回|`fixHistory` / `fixStockChild` 的空历史子模态层级清晰：遮罩、标题、关闭键、空态说明都在中央；`fixHistoryBack` 与 `fixStockParent` 显示回到右侧管理／股票抽屉，导入入口、股票卡片和“查看导入记录”按钮的层次可读，焦点边框也没有被背景图吞掉。`modalData` 的数据范围说明和“查看完整数据并暂停复盘”动作可定位，`modalCheckBack` 的主图恢复完整。|**视觉部分通过，功能覆盖仍 NOT VERIFIED**。指定图只显示空历史，没有实际历史记录、检查结果或子历史内容；没有可见的“子模态 → 父抽屉 → 原回合”的动作序列，不能据此证明权限／已揭示范围和取消语义。|
|F08 通知、关闭与确认弹层|`modalData` 的中央确认层有明显遮罩、标题和单一主动作；`modalExport` 的导出层覆盖关系明确，顶部标签、范围说明、风险提示和关闭键可见；`modalCancel` / `modalBack` 返回后主图、成交标记和底栏未被残留遮罩覆盖。|**视觉部分通过，F08 整项仍 NOT VERIFIED**。`modalExport` 内容较长，第二个快照卡片在视口底缘被截到，截图中没有明显滚动提示，属于 P2 可读性风险。静态图没有证明确认层打开时底图快捷键被阻断、关闭不解除业务阻断、Esc/Tab 栈顶派发或回焦。|

## 具体视觉发现

1. 来源条的主图预算目前可接受：`runNarrow` 的来源说明、右侧运行标识、事实行和底栏同时可见；`wideModern` / `wideReport` 的宽档图表没有异常缩窄。`csv4` 的报告字段与本地成交信息有明确的“仅作来源对照，不并入本地成交账本的计算”分隔，满足来源／本地计算的视觉层次。
2. N10 窄档展开是本轮唯一明确的来源条视觉缺陷：`narrowModern.png` 和 `narrowOther.png` 的长运行标识浮层贴着来源行下边缘，文字行与下面的事实行距离过小，长 ID 的末端可读性弱。它没有盖住 K 线，但应作为 P2 修复或重新留图项。
3. N05 旧版 `allResult.png` 的两个股票卡片保留很大的空白卡体，但标题、周期可用性和维护入口有清晰层次；这属于密度偏松而非遮挡。修复后的 `lastAllResult` / `lastRetryResult` 补上统计和实际重试数量，未见原报告所述的“无结果统计、重试词不清”的旧缺陷。
4. N06 两组空历史模态在深色遮罩下对比度和中央定位正常；父抽屉的宽度、导入三入口和历史入口层次正常。由于没有非空历史或检查详情截图，不能把空态的清晰度外推为实际数据层级已通过。
5. `modalExport.png` 的长内容在 900 高度内需要滚动才能看到后续卡片；当前画面没显示明显滚动 affordance。它没有覆盖标题或关闭键，但“所有导出范围与继续／取消动作均在首屏可定位”不能由该图确认。

## 未覆盖与阻断声明

- 未执行鼠标点击、Tab 正向／反向、Esc、J/K、嵌套模态逐层关闭、重试中途取消或返回原入口；因此不代签交互、键盘焦点、焦点恢复和快捷键隔离。
- 未执行真实读屏器、实体辅助设备或语音输出；不以 AX 文本快照代签读屏可用性。
- 未覆盖 N05 的真实重复提交和服务端结果、不覆盖 N06 的真实导入／检查业务、不覆盖 N10 的真实模拟来源路由与持久化返回链。
- 本报告是 N05/N06/F08/N10 的独立视觉分项，不是整页评分，也不改变 `DESIGN-COVERAGE.md` 中主控的功能结论。上述 NOT VERIFIED 和 P2 风险应在整体验收中保留，不能用“截图看起来正常”清除。
