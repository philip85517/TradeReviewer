# 第三期 · 决策归属与成交时间

主控沿用隔离 price 库，FB 第 9 回合，1440×900，Chrome 100% DPR 1，键盘与鼠标。交易源的三笔成交未变。按[状态表](../STATE.md)区别显式选决策和逐根推进。下表时间均为 2018 年美东时间。PNG 同名 JSON 含 AX 和交互，-assoc.json 记录评价与工作根节点，-own.json 另存实际编辑和分阶段数据。核对可见范围使用当前 editingContext 的 revealedCandleCursor、executionCursor 和界面实际最后一根完整柱，根节点可能保留先前完整日线的截止。

## E09 多份评价

沿用[上次重关联](../../../../../.data/b-impl/fresh/multiRelink.png)后的两笔退出。[合并前](../../../../../.data/b-impl/p3/price/base/beforeMerge-assoc.json) → [确认](../../../../../.data/b-impl/p3/price/base/nineMerge.png) → [待选择](../../../../../.data/b-impl/p3/price/base/merged9.png)。第 74 版两个 linked，当前选项空。选[评价 1](../../../../../.data/b-impl/p3/price/base/choice1-assoc.json)，第 75 版采用尾号 2:52。再选[评价 2](../../../../../.data/b-impl/p3/price/base/choice2.png)，[第 76 版](../../../../../.data/b-impl/p3/price/base/choice2-assoc.json)采用 3:8。[整页重载经第 2 回合切回](../../../../../.data/b-impl/p3/price/base/decisionRead.json)下拉框仍选评价 2，提前退出否。原先的评价 1 提前退出是仍在。[落库](../../../../../.data/b-impl/p3/price/base/decisionRead-assoc.json)两份均关联到第二项，当前采用 3:8。合并不自动选最近版本。

## R04 首笔、合并及边界

|操作|已显示|持仓|画面证据|
|---|---|---|---|
|回到入场前再按 J|0|0|[未跳到末尾](../../../../../.data/b-impl/p3/price/base/checkj9.png)|
|K|09:51:12 买 80|80|[首笔](../../../../../.data/b-impl/p3/price/base/checkk10.png)|
|K|10:05:57 卖 40|40|[第二个决策首笔](../../../../../.data/b-impl/p3/price/base/checkk11.png)|
|K|保持 2 笔|40|[未开启事后或越过边界](../../../../../.data/b-impl/p3/price/base/checkk12.json)|
|J 再 J|仅 09:51:12|80|[返回](../../../../../.data/b-impl/p3/price/base/checkj13.png)和[留在第一项](../../../../../.data/b-impl/p3/price/base/checkj14.png)|

上述操作最后可见日线均为 04-09 16:00，开高低收 157.82、160.53、156.04、157.93。未收盘时以事实行与左栏逐笔显示，AX 中没有第二次卖出 12:15:41 或 159.4。另核[显式选中第二项](../../../../../.data/b-impl/p3/price/base/progress2-own.json)持仓上下文止于 14:05:57 UTC 和 2:52。缺柱场景未覆盖。

## G06 可见事实与正在写的决策

选[第一项](../../../../../.data/b-impl/p3/price/base/decisionOne.png)，从 09:51 按下一根，主图多出 [04-10 日线](../../../../../.data/b-impl/p3/price/base/stepOne.png)，收盘 165.04。最新变为 12:15 卖出 40 股 × 159.4，当前编写仍为决策 1。[画水平线](../../../../../.data/b-impl/p3/price/base/addFirst.png)后第 88 版，[整页重新进入](../../../../../.data/b-impl/p3/price/base/reopenFirst.png)仍可见。核对[写入](../../../../../.data/b-impl/p3/price/base/addFirst-own.json)和[读回](../../../../../.data/b-impl/p3/price/base/reopenFirst-own.json)，新增 z7g0w 和两篇旧文字一起归 2:48，非卖出决策 2:52。按[上一根](../../../../../.data/b-impl/p3/price/base/hideLate.png)退至首笔前，右栏切回持仓过程，画布、[可访问树](../../../../../.data/b-impl/p3/price/base/hideLate.json)无该决策、文字、后续成交明细，保留回退提示。[快照归属纠错](p3-price.md)另列。

## E11 三阶段笔记与图文混编

同一回合先[入场前](../../../../../.data/b-impl/p3/price/base/mixPre.png)写观察条件，K 到 09:51 买入后[持仓](../../../../../.data/b-impl/p3/price/base/mixHold.png)写减仓计划，保存一张快照，确认揭示完整行情后[事后](../../../../../.data/b-impl/p3/price/base/mixPost.png)写成交观察。每段分别收栏、打开、比对原值。曾看过后续，因此三段标为补记。第 96 版 [working.notes](../../../../../.data/b-impl/p3/price/base/mixPost-dbnotes.json) 是三个独立条目。

回到持仓，双击[第一笔图上文字](../../../../../.data/b-impl/p3/price/base/editLinked.png)改为[第二版](../../../../../.data/b-impl/p3/price/base/mixHoldV2-note.json)。整页重新载入，经其他回合切回，第 103 版[读库](../../../../../.data/b-impl/p3/price/base/readThree-dbnotes.json)比对三段笔记与第 96 版逐项相等，退出评价与第 97 版逐项相等。页面上[事后](../../../../../.data/b-impl/p3/price/base/readThree.png)可见最后一笔，[入场前](../../../../../.data/b-impl/p3/price/base/preLoaded.png)隐藏后两段笔记、图上文字、后续成交及已存图，[回持仓](../../../../../.data/b-impl/p3/price/base/holdLoaded.png)可见图上文字第二版、持仓笔记和首笔，未提前显示卖出。快照里仍保留第一版文字。

## S03、C10、G04 留存图时间

[原已存列表](../../../../../.data/b-impl/p3/price/base/evPopup.png)写 04-10 16:00，来自定位当日的日线槽位。点开[真实快照](../../../../../.data/b-impl/p3/price/base/peekTime.png)却是 04-09 16:00。更改两个展示位置的取值，读取冻结 candles 最后一根的 knowledgeAt，保持交易和存储原值。重开[已存](../../../../../.data/b-impl/p3/price/base/fixedTime.png) → [进入](../../../../../.data/b-impl/p3/price/base/fixedPeek.png)，均为 04-09 16:00，买入发生在 04-10 09:51，不能预知当日收盘。无柱显示暂无行情。[两项定位测试](../../../../../.data/b-impl/p3/list.log)。

在下一项卖出决策再存[第二张](../../../../../.data/b-impl/p3/price/base/secondSnap.png)，推进至当日完整收盘，打开交易列表的决策记录，进入[拆分当前决策](../../../../../.data/b-impl/p3/price/base/splitTime.png)。两张留存图的选项时间仍按 04-09 16:00，取消后[合并决策不变](../../../../../.data/b-impl/p3/price/base/cancelPair.png)。

## E08 退出评价和人工评价的证据

- [原选项](../../../../../.data/b-impl/p3/price/base/evOpen.png)含 Text r1。[第 97 版](../../../../../.data/b-impl/p3/price/base/evBoth-dbnotes.json)选定留存图和第一版文字，删除时[长编号直接暴露](../../../../../.data/b-impl/p3/price/base/evMiss.png)。工作文字改版后，原版尚在快照但[未显示正在引用](../../../../../.data/b-impl/p3/price/base/evChanged.png)。第一次修正后仍有[同日同名](../../../../../.data/b-impl/p3/price/base/dupManual.png)和[两项相同失效提示](../../../../../.data/b-impl/p3/price/base/dupeMissing.png)。
- 第 5 回合独立 ink 库，两处[空状态](../../../../../.data/b-impl/p3/ink/base/emptyPair.png)均显示暂无可关联的图上文字或留存快照。第 9 回合 price 库，退出评价按[已存列表顺序](../../../../../.data/b-impl/p3/price/base/snapshotOrder.png)显示序号。序号随列表重排，仅为当前定位。快照 2 留有旧版，故[仍关联第一版](../../../../../.data/b-impl/p3/price/base/revLabel.png)，不勾选工作文字第二版。人工标签入口另选[第一版文字和快照 1](../../../../../.data/b-impl/p3/price/base/manualTwo.png)，两份评价关联不同快照。
- [删除快照 2](../../../../../.data/b-impl/p3/price/base/evidenceMissing.png)，退出评价提示快照和文字失效，人工评价仅旧文字失效。[撤销](../../../../../.data/b-impl/p3/price/base/evidenceBack.png)，整页重载，再经第 2 回合回到第 9 回合。[人工](../../../../../.data/b-impl/p3/price/base/evidenceReload.png)仍勾选第一版及快照 1，[退出](../../../../../.data/b-impl/p3/price/base/evidenceNarrow.png)仍为快照 2、提示旧文字版本，无失效信息。第 113、114、115 版和重载后[逐项比较](../../../../../.data/b-impl/p3/evidence-comparison.log)，三段笔记、[退出评价](../../../../../.data/b-impl/p3/price/base/evidenceReload-dbnotes.json)、[人工评价](../../../../../.data/b-impl/p3/price/base/evidenceReload-manual.json)均相等，快照数量 2→1→2→2。实际数据用原标识关联。
- 1080×800 再次删除，关闭已存浮层，[展开原标识](../../../../../.data/b-impl/p3/price/base/narrowIds.png)，两段长标识右缘分别为 1028、1055 px。再开已存，撤销至[第 117 版](../../../../../.data/b-impl/p3/price/base/narrowRestored-dbnotes.json)。测试覆盖编辑中的评价，正式留存撤回未随此项重复验证。局部结果补充 [save3 报告](p3-save.md)的空样本限制。

### 主控对独立视觉意见的复核

[独立复核](p3-visual.md)指出历史图仍有英文和内部编号。按[逐张可见文本与取样时间](../../../../../.data/b-impl/p3/visible-labels.log)，03:37–03:39 的 evOpen、evMiss、evChanged 是修复前失败，保留 FAIL。03:42–03:44 的 revLabel、manualTwo、evidenceMissing、evidenceBack、evidenceReload、evidenceNarrow 以及再次撤销后均无旧标签或默认展开的编号。当前两个选项生成函数均为中文，原标识只在主动查看详情后显示。故 E08 最终样本通过。

G04 的首组编号为现存决策键，其他组默认编号可改。按[冻结表 G04](../DESIGN-COVERAGE.md)与[历史交互](../../../../../.scratch/a-impl/DESIGN-COVERAGE.md)必须保留可见编号和冲突校验。本次未改编号或摘要化可编辑的值。界面仍有 futu 前缀的长组号，可读性局限保留，未计入真人理解率。
